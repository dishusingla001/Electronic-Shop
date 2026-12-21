import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app, db, register, catalogFixture } from '../helpers.js'
describe('partial update regressions', () => {
  it('preserves cost, tax, inactive state and attributes during a price-only edit', async () => {
    const f = await catalogFixture()
    const admin = await register('ADMIN')
    await db.variant.update({
      where: { id: f.variant.id },
      data: { active: false, attributes: { create: { key: 'Colour', value: 'Blue' } } },
    })
    const result = await request(app)
      .patch(`/api/v1/variants/${f.variant.id}`)
      .auth(admin.token, { type: 'bearer' })
      .send({ priceMinor: 12000 })
    expect(result.status).toBe(200)
    expect(result.body.data.costMinor).toBe('6000')
    expect(result.body.data.taxRateBps).toBe(1800)
    expect(result.body.data.active).toBe(false)
    expect(result.body.data.attributes).toHaveLength(1)
    expect(
      (
        await request(app)
          .patch(`/api/v1/variants/${f.variant.id}`)
          .auth(admin.token, { type: 'bearer' })
          .send({})
      ).status,
    ).toBe(422)
    const explicit = await request(app)
      .patch(`/api/v1/variants/${f.variant.id}`)
      .auth(admin.token, { type: 'bearer' })
      .send({ costMinor: 0, taxRateBps: 0, active: true, attributes: {} })
    expect(explicit.status).toBe(200)
    expect(explicit.body.data.costMinor).toBe('0')
    expect(explicit.body.data.taxRateBps).toBe(0)
    expect(explicit.body.data.attributes).toEqual([])
  })
  it('does not reactivate records or reset supplier lead times during a name edit', async () => {
    const f = await catalogFixture()
    const admin = await register('ADMIN')
    await db.product.update({ where: { id: f.product.id }, data: { active: false } })
    await db.category.update({ where: { id: f.category.id }, data: { active: false } })
    const product = await request(app)
      .patch(`/api/v1/products/${f.product.id}`)
      .auth(admin.token, { type: 'bearer' })
      .send({ name: 'Renamed product' })
    expect(product.body.data.active).toBe(false)
    const category = await request(app)
      .patch(`/api/v1/categories/${f.category.id}`)
      .auth(admin.token, { type: 'bearer' })
      .send({ name: 'Renamed category' })
    expect(category.body.data.active).toBe(false)
    const supplier = await db.supplier.create({
      data: {
        name: 'Inactive supplier',
        email: 'inactive@example.com',
        active: false,
        leadDays: 12,
      },
    })
    const patched = await request(app)
      .patch(`/api/v1/suppliers/${supplier.id}`)
      .auth(admin.token, { type: 'bearer' })
      .send({ name: 'Renamed supplier' })
    expect(patched.body.data.active).toBe(false)
    expect(patched.body.data.leadDays).toBe(12)
  })
  it('does not change marketing consent while staff edit internal notes', async () => {
    const customer = await register()
    const admin = await register('ADMIN')
    const profile = await db.customer.update({
      where: { userId: customer.user.id },
      data: { marketingConsent: true },
    })
    expect(
      (
        await request(app)
          .patch(`/api/v1/customers/${profile.id}`)
          .auth(admin.token, { type: 'bearer' })
          .send({ notes: 'A support note' })
      ).status,
    ).toBe(200)
    expect(
      (await db.customer.findUniqueOrThrow({ where: { id: profile.id } })).marketingConsent,
    ).toBe(true)
    const spec = (await request(app).get('/api/openapi.json')).body
    expect(
      spec.paths['/api/v1/variants/{id}'].patch.requestBody.content['application/json'].schema
        .properties.costMinor.default,
    ).toBeUndefined()
  })
})
