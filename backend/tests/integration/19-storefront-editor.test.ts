import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { app, catalogFixture, db, register } from '../helpers.js'
describe('Storefront integration contracts', () => {
  it('saves catalog metadata and SKU atomically, replays once, and never changes stock', async () => {
    const admin = await register('ADMIN')
    const fixture = await catalogFixture(7)
    const key = crypto.randomUUID()
    const payload = {
      name: 'Editor washer',
      brandName: 'Editor brand',
      categoryId: fixture.category.id,
      description: 'An atomic catalog item.',
      sku: `EDITOR-${crypto.randomUUID()}`,
      variantName: 'Front load',
      priceMinor: 3200000,
      costMinor: 2200000,
      taxRateBps: 1800,
      active: true,
      attributes: { Capacity: '8 kg' },
    }
    const save = () =>
      request(app)
        .post('/api/v1/admin/catalog-items')
        .auth(admin.token, { type: 'bearer' })
        .set('Idempotency-Key', key)
        .send(payload)
    const first = await save(),
      replay = await save()
    expect(first.status).toBe(200)
    expect(replay.status).toBe(200)
    expect(replay.body.data.variant.id).toBe(first.body.data.variant.id)
    expect(replay.body.data.replayed).toBe(true)
    expect(await db.variant.count({ where: { sku: payload.sku } })).toBe(1)
    const before = await db.product.count()
    const failed = await request(app)
      .post('/api/v1/admin/catalog-items')
      .auth(admin.token, { type: 'bearer' })
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        ...payload,
        name: 'Must roll back',
        brandName: `Rollback brand ${crypto.randomUUID()}`,
      })
    expect(failed.status).toBe(409)
    expect(await db.product.count()).toBe(before)
    const edited = await request(app)
      .post('/api/v1/admin/catalog-items')
      .auth(admin.token, { type: 'bearer' })
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        ...payload,
        productId: fixture.product.id,
        variantId: fixture.variant.id,
        sku: fixture.variant.sku,
      })
    expect(edited.status).toBe(200)
    const balance = await db.inventoryBalance.findUniqueOrThrow({
      where: { id: fixture.balance.id },
    })
    expect(balance.onHand).toBe(7)
    expect(edited.body.data.variant.priceMinor).toBe('3200000')
  })
  it('denies customer editing and cross-product variant identifiers', async () => {
    const customer = await register()
    const admin = await register('ADMIN')
    const a = await catalogFixture(),
      b = await catalogFixture()
    const payload = {
      productId: a.product.id,
      variantId: b.variant.id,
      name: 'Invalid edit',
      brandName: 'Test',
      categoryId: a.category.id,
      description: 'An invalid product/variant pair.',
      sku: b.variant.sku,
      variantName: 'Standard',
      priceMinor: 1000,
      costMinor: 0,
      taxRateBps: 0,
      active: true,
      attributes: {},
    }
    for (const [token, status] of [
      [customer.token, 403],
      [admin.token, 404],
    ] as const) {
      const result = await request(app)
        .post('/api/v1/admin/catalog-items')
        .auth(token, { type: 'bearer' })
        .set('Idempotency-Key', crypto.randomUUID())
        .send(payload)
      expect(result.status).toBe(status)
    }
    expect((await db.product.findUniqueOrThrow({ where: { id: a.product.id } })).name).toBe(
      a.product.name,
    )
  })
  it('protects occupied category groups and deletes only empty groups with an audit record', async () => {
    const admin = await register('ADMIN'),
      fixture = await catalogFixture()
    const occupied = await request(app)
      .delete(`/api/v1/categories/${fixture.category.id}`)
      .auth(admin.token, { type: 'bearer' })
    expect(occupied.status).toBe(409)
    const parent = await db.category.create({
      data: { name: 'Empty parent', slug: `empty-${crypto.randomUUID()}` },
    })
    const child = await db.category.create({
      data: { name: 'Empty child', slug: `empty-${crypto.randomUUID()}`, parentId: parent.id },
    })
    expect(
      (
        await request(app)
          .delete(`/api/v1/categories/${parent.id}`)
          .auth(admin.token, { type: 'bearer' })
      ).status,
    ).toBe(409)
    expect(
      (
        await request(app)
          .delete(`/api/v1/categories/${child.id}`)
          .auth(admin.token, { type: 'bearer' })
      ).status,
    ).toBe(204)
    expect(
      (
        await request(app)
          .delete(`/api/v1/categories/${parent.id}`)
          .auth(admin.token, { type: 'bearer' })
      ).status,
    ).toBe(204)
    expect(
      await db.auditLog.count({ where: { action: 'category.deleted', entityId: parent.id } }),
    ).toBe(1)
  })
  it('stores support requests with account isolation and exposes only public checkout configuration', async () => {
    const a = await register(),
      b = await register(),
      staff = await register('SUPPORT')
    expect(
      (
        await request(app)
          .post('/api/v1/support/requests')
          .send({ topic: 'Test', message: 'No account' })
      ).status,
    ).toBe(401)
    const saved = await request(app)
      .post('/api/v1/support/requests')
      .auth(a.token, { type: 'bearer' })
      .send({ topic: 'Order question', message: 'Please check my order.' })
    expect(saved.status).toBe(201)
    const mine = await request(app)
      .get('/api/v1/support/requests')
      .auth(a.token, { type: 'bearer' })
    const other = await request(app)
      .get('/api/v1/support/requests')
      .auth(b.token, { type: 'bearer' })
    const all = await request(app)
      .get('/api/v1/support/requests')
      .auth(staff.token, { type: 'bearer' })
    expect(mine.body.data.map((r: { id: string }) => r.id)).toContain(saved.body.data.id)
    expect(other.body.data).toEqual([])
    expect(all.body.data.map((r: { id: string }) => r.id)).toContain(saved.body.data.id)
    const config = await request(app).get('/api/v1/store/config')
    expect(config.body.data).toEqual({ currency: 'INR', shippingMinor: 0, reservationMinutes: 15 })
  })
})
