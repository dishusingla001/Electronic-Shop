import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app, db, register, catalogFixture } from '../helpers.js'
describe('carts and wishlists', () => {
  it('calculates current server prices, rejects client prices and does not reserve stock', async () => {
    const f = await catalogFixture(5)
    const a = await register()
    expect(
      (
        await request(app)
          .put(`/api/v1/cart/items/${f.variant.id}`)
          .auth(a.token, { type: 'bearer' })
          .send({ quantity: 2, priceMinor: 1 })
      ).status,
    ).toBe(422)
    expect(
      (
        await request(app)
          .put(`/api/v1/cart/items/${f.variant.id}`)
          .auth(a.token, { type: 'bearer' })
          .send({ quantity: 2 })
      ).status,
    ).toBe(200)
    let cart = await request(app).get('/api/v1/cart').auth(a.token, { type: 'bearer' })
    expect(cart.body.data.totalMinor).toBe('23600')
    expect(JSON.stringify(cart.body)).not.toContain('costMinor')
    expect(
      (await db.inventoryBalance.findUniqueOrThrow({ where: { id: f.balance.id } })).reserved,
    ).toBe(0)
    await db.variant.update({ where: { id: f.variant.id }, data: { priceMinor: 20000n } })
    cart = await request(app).get('/api/v1/cart').auth(a.token, { type: 'bearer' })
    expect(cart.body.data.totalMinor).toBe('47200')
    expect(
      (
        await request(app)
          .put(`/api/v1/cart/items/${f.variant.id}`)
          .auth(a.token, { type: 'bearer' })
          .send({ quantity: 6 })
      ).status,
    ).toBe(409)
  })
  it('isolates customer carts and wishlist data', async () => {
    const f = await catalogFixture()
    const a = await register(),
      b = await register()
    await request(app)
      .put(`/api/v1/cart/items/${f.variant.id}`)
      .auth(a.token, { type: 'bearer' })
      .send({ quantity: 1 })
    expect(
      (await request(app).get('/api/v1/cart').auth(b.token, { type: 'bearer' })).body.data.items,
    ).toEqual([])
    await request(app)
      .delete(`/api/v1/cart/items/${f.variant.id}`)
      .auth(b.token, { type: 'bearer' })
    expect(
      (await request(app).get('/api/v1/cart').auth(a.token, { type: 'bearer' })).body.data.items,
    ).toHaveLength(1)
    for (let i = 0; i < 2; i++)
      expect(
        (
          await request(app)
            .put(`/api/v1/wishlist/items/${f.variant.id}`)
            .auth(a.token, { type: 'bearer' })
        ).status,
      ).toBe(200)
    expect(
      (await request(app).get('/api/v1/wishlist').auth(a.token, { type: 'bearer' })).body.meta
        .total,
    ).toBe(1)
    expect(
      (await request(app).get('/api/v1/wishlist').auth(b.token, { type: 'bearer' })).body.meta
        .total,
    ).toBe(0)
    expect(
      (
        await request(app)
          .delete(`/api/v1/wishlist/items/${f.variant.id}`)
          .auth(a.token, { type: 'bearer' })
      ).status,
    ).toBe(204)
  })
  it('rejects deactivated products before adding to a cart', async () => {
    const f = await catalogFixture()
    const a = await register()
    await db.product.update({ where: { id: f.product.id }, data: { active: false } })
    expect(
      (
        await request(app)
          .put(`/api/v1/cart/items/${f.variant.id}`)
          .auth(a.token, { type: 'bearer' })
          .send({ quantity: 1 })
      ).status,
    ).toBe(404)
  })
})
