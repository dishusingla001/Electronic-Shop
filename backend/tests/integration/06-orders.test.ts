import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app, db, register, catalogFixture, addressFixture, checkoutFixture } from '../helpers.js'
import { expireOrders } from '../../src/modules/orders/service.js'
describe('orders and stock reservations', () => {
  it('creates immutable snapshots, clears the cart and replays checkout safely', async () => {
    const f = await catalogFixture(5)
    const c = await register()
    const address = await addressFixture(c.user.id)
    await request(app)
      .put(`/api/v1/cart/items/${f.variant.id}`)
      .auth(c.token, { type: 'bearer' })
      .send({ quantity: 2 })
    const k = crypto.randomUUID()
    const checkout = () =>
      request(app)
        .post('/api/v1/orders')
        .auth(c.token, { type: 'bearer' })
        .set('Idempotency-Key', k)
        .send({ addressId: address.id })
    const first = await checkout()
    expect(first.status).toBe(201)
    expect(first.body.data.order.totalMinor).toBe('23600')
    expect(JSON.stringify(first.body)).not.toContain('unitCostMinor')
    const again = await checkout()
    expect(again.status).toBe(200)
    expect(again.body.data.order.id).toBe(first.body.data.order.id)
    const balance = await db.inventoryBalance.findUniqueOrThrow({ where: { id: f.balance.id } })
    expect(balance.onHand).toBe(5)
    expect(balance.reserved).toBe(2)
    expect(
      (await request(app).get('/api/v1/cart').auth(c.token, { type: 'bearer' })).body.data.items,
    ).toEqual([])
    await db.variant.update({ where: { id: f.variant.id }, data: { priceMinor: 999999n } })
    await db.address.update({ where: { id: address.id }, data: { city: 'Changed' } })
    const detail = await request(app)
      .get(`/api/v1/orders/${first.body.data.order.id}`)
      .auth(c.token, { type: 'bearer' })
    expect(detail.body.data.totalMinor).toBe('23600')
    expect(detail.body.data.address.city).toBe('Bengaluru')
    await expect(
      db.orderItem.update({
        where: { id: detail.body.data.items[0].id },
        data: { unitPriceMinor: 1n },
      }),
    ).rejects.toThrow()
  })
  it('does not oversell the final unit under concurrent checkouts', async () => {
    const f = await catalogFixture(1)
    const a = await register(),
      b = await register()
    const aa = await addressFixture(a.user.id),
      ba = await addressFixture(b.user.id)
    for (const c of [a, b])
      expect(
        (
          await request(app)
            .put(`/api/v1/cart/items/${f.variant.id}`)
            .auth(c.token, { type: 'bearer' })
            .send({ quantity: 1 })
        ).status,
      ).toBe(200)
    const checkout = (token: string, addressId: string) =>
      request(app)
        .post('/api/v1/orders')
        .auth(token, { type: 'bearer' })
        .set('Idempotency-Key', crypto.randomUUID())
        .send({ addressId })
    const results = await Promise.all([checkout(a.token, aa.id), checkout(b.token, ba.id)])
    expect(results.map((r) => r.status).sort()).toEqual([201, 409])
    const balance = await db.inventoryBalance.findUniqueOrThrow({ where: { id: f.balance.id } })
    expect(balance.onHand).toBe(1)
    expect(balance.reserved).toBe(1)
    expect(await db.orderItem.count({ where: { variantId: f.variant.id } })).toBe(1)
  })
  it('hides other customer orders and only cancels unpaid orders once', async () => {
    const f = await checkoutFixture(2, 5)
    const other = await register()
    expect(
      (await request(app).get(`/api/v1/orders/${f.order.id}`).auth(other.token, { type: 'bearer' }))
        .status,
    ).toBe(404)
    expect(
      (
        await request(app)
          .post(`/api/v1/orders/${f.order.id}/cancel`)
          .auth(other.token, { type: 'bearer' })
      ).status,
    ).toBe(404)
    for (let i = 0; i < 2; i++)
      expect(
        (
          await request(app)
            .post(`/api/v1/orders/${f.order.id}/cancel`)
            .auth(f.customer.token, { type: 'bearer' })
        ).status,
      ).toBe(200)
    const balance = await db.inventoryBalance.findUniqueOrThrow({ where: { id: f.balance.id } })
    expect(balance.reserved).toBe(0)
    expect(balance.onHand).toBe(5)
    expect(
      await db.stockMovement.count({ where: { referenceId: f.order.id, kind: 'RELEASE' } }),
    ).toBe(1)
  })
  it('expires stale reservations safely and prevents unpaid fulfilment', async () => {
    const f = await checkoutFixture()
    await db.order.update({
      where: { id: f.order.id },
      data: { expiresAt: new Date(Date.now() - 60000) },
    })
    expect((await expireOrders()).expired).toBe(1)
    expect((await expireOrders()).expired).toBe(0)
    expect(
      (await db.inventoryBalance.findUniqueOrThrow({ where: { id: f.balance.id } })).reserved,
    ).toBe(0)
    const sales = await register('SALES')
    expect(
      (
        await request(app)
          .patch(`/api/v1/orders/${f.order.id}/status`)
          .auth(sales.token, { type: 'bearer' })
          .send({ status: 'SHIPPED' })
      ).status,
    ).toBe(409)
  })
})
