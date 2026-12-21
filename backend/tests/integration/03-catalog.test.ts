import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app, db, register, catalogFixture } from '../helpers.js'
describe('categories, products and variants', () => {
  it('does not advertise secondary-location stock for default-location checkout', async () => {
    const f = await catalogFixture(0)
    const other = await db.location.create({ data: { name: `Secondary ${crypto.randomUUID()}` } })
    await db.inventoryBalance.create({
      data: { variantId: f.variant.id, locationId: other.id, onHand: 10 },
    })
    const product = await request(app).get(`/api/v1/products/${f.product.id}`)
    expect(product.body.data.variants[0].available).toBe(0)
    const customer = await register()
    expect(
      (
        await request(app)
          .put(`/api/v1/cart/items/${f.variant.id}`)
          .auth(customer.token, { type: 'bearer' })
          .send({ quantity: 1 })
      ).status,
    ).toBe(409)
  })
  it('only staff can create products and public responses never expose unit costs', async () => {
    const f = await catalogFixture()
    const customer = await register()
    expect(
      (
        await request(app)
          .post('/api/v1/products')
          .auth(customer.token, { type: 'bearer' })
          .send({})
      ).status,
    ).toBe(403)
    const detail = await request(app).get(`/api/v1/products/${f.product.id}`)
    expect(detail.status).toBe(200)
    expect(detail.body.data.variants[0].priceMinor).toBe('10000')
    expect(detail.body.data.variants[0].available).toBe(20)
    expect(JSON.stringify(detail.body)).not.toContain('costMinor')
    const admin = await register('ADMIN')
    const staff = await request(app)
      .get(`/api/v1/admin/products?q=${f.product.name}`)
      .auth(admin.token, { type: 'bearer' })
    expect(staff.body.data[0].variants[0].costMinor).toBe('6000')
  })
  it('creates normalized variants and rejects duplicate SKUs and unsafe price inputs', async () => {
    const f = await catalogFixture()
    const admin = await register('ADMIN')
    const input = {
      name: 'Created product',
      slug: `new-${crypto.randomUUID()}`,
      description: 'Created through API',
      categoryId: f.category.id,
      brandId: f.brand.id,
      variants: [
        {
          sku: `NEW-${crypto.randomUUID()}`,
          name: 'Blue 128 GB',
          priceMinor: 25000,
          costMinor: 18000,
          attributes: { Colour: 'Blue', Storage: '128 GB' },
        },
      ],
    }
    const created = await request(app)
      .post('/api/v1/products')
      .auth(admin.token, { type: 'bearer' })
      .send(input)
    expect(created.status).toBe(201)
    expect(created.body.data.variants[0].attributes).toHaveLength(2)
    const duplicate = await request(app)
      .post(`/api/v1/products/${created.body.data.id}/variants`)
      .auth(admin.token, { type: 'bearer' })
      .send(input.variants[0])
    expect(duplicate.status).toBe(409)
    const bad = await request(app)
      .patch(`/api/v1/variants/${created.body.data.variants[0].id}`)
      .auth(admin.token, { type: 'bearer' })
      .send({ priceMinor: -1 })
    expect(bad.status).toBe(422)
  })
  it('filters and paginates without exposing inactive products', async () => {
    const f = await catalogFixture()
    const list = await request(app).get(
      `/api/v1/products?categoryId=${f.category.id}&minPriceMinor=9000&maxPriceMinor=12000&limit=1`,
    )
    expect(list.body.meta.total).toBe(1)
    expect(list.body.data[0].id).toBe(f.product.id)
    await db.product.update({ where: { id: f.product.id }, data: { active: false } })
    expect((await request(app).get(`/api/v1/products/${f.product.id}`)).status).toBe(404)
    expect(
      (await request(app).get(`/api/v1/products?categoryId=${f.category.id}`)).body.data,
    ).toEqual([])
  })
  it('prevents category cycles and audits metadata changes', async () => {
    const f = await catalogFixture()
    const admin = await register('ADMIN')
    const child = await request(app)
      .post('/api/v1/categories')
      .auth(admin.token, { type: 'bearer' })
      .send({ name: 'Child', slug: `child-${crypto.randomUUID()}`, parentId: f.category.id })
    expect(child.status).toBe(201)
    const cycle = await request(app)
      .patch(`/api/v1/categories/${f.category.id}`)
      .auth(admin.token, { type: 'bearer' })
      .send({ parentId: child.body.data.id })
    expect(cycle.status).toBe(409)
    expect(
      await db.auditLog.count({
        where: { entityId: child.body.data.id, action: 'category.created' },
      }),
    ).toBe(1)
  })
})
