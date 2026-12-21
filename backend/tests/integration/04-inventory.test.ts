import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app, db, register, catalogFixture } from '../helpers.js'
describe('inventory, suppliers and purchase receipts', () => {
  it('applies adjustments once and rejects removal of reserved stock', async () => {
    const f = await catalogFixture(10)
    const manager = await register('INVENTORY')
    const data = {
      variantId: f.variant.id,
      locationId: f.location.id,
      quantity: 5,
      reason: 'New stock',
    }
    const command = crypto.randomUUID()
    const first = await request(app)
      .post('/api/v1/inventory/adjustments')
      .auth(manager.token, { type: 'bearer' })
      .set('Idempotency-Key', command)
      .send(data)
    expect(first.status).toBe(201)
    expect(
      (
        await request(app)
          .post('/api/v1/inventory/adjustments')
          .auth(manager.token, { type: 'bearer' })
          .set('Idempotency-Key', command)
          .send(data)
      ).status,
    ).toBe(200)
    expect(
      (await db.inventoryBalance.findUniqueOrThrow({ where: { id: f.balance.id } })).onHand,
    ).toBe(15)
    expect(
      (
        await request(app)
          .post('/api/v1/inventory/adjustments')
          .auth(manager.token, { type: 'bearer' })
          .set('Idempotency-Key', command)
          .send({ ...data, quantity: 6 })
      ).status,
    ).toBe(409)
    await db.inventoryBalance.update({ where: { id: f.balance.id }, data: { reserved: 12 } })
    const denied = await request(app)
      .post('/api/v1/inventory/adjustments')
      .auth(manager.token, { type: 'bearer' })
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ ...data, quantity: -4 })
    expect(denied.status).toBe(409)
    expect(
      (await db.inventoryBalance.findUniqueOrThrow({ where: { id: f.balance.id } })).onHand,
    ).toBe(15)
    await expect(
      db.inventoryBalance.update({ where: { id: f.balance.id }, data: { onHand: -1 } }),
    ).rejects.toThrow()
    await expect(
      db.stockMovement.update({
        where: { id: first.body.data.movement.id },
        data: { reason: 'changed' },
      }),
    ).rejects.toThrow()
  })
  it('receives partial purchases, detects duplicates and rolls back over-receipts', async () => {
    const f = await catalogFixture(10)
    const manager = await register('INVENTORY')
    const auth = { Authorization: `Bearer ${manager.token}` }
    const supplier = await request(app)
      .post('/api/v1/suppliers')
      .set(auth)
      .send({ name: 'Test Supply', email: 'supplier@example.com', leadDays: 3 })
    expect(supplier.status).toBe(201)
    const po = await request(app)
      .post('/api/v1/purchase-orders')
      .set(auth)
      .send({
        supplierId: supplier.body.data.id,
        locationId: f.location.id,
        items: [{ variantId: f.variant.id, quantity: 5, unitCostMinor: 5000 }],
      })
    expect(po.status).toBe(201)
    const id = po.body.data.id,
      itemId = po.body.data.items[0].id
    expect(
      (
        await request(app)
          .post(`/api/v1/purchase-orders/${id}/status`)
          .set(auth)
          .send({ status: 'ORDERED' })
      ).status,
    ).toBe(200)
    const k = crypto.randomUUID()
    const receipt = { reference: 'Delivery 1', items: [{ purchaseItemId: itemId, quantity: 3 }] }
    expect(
      (
        await request(app)
          .post(`/api/v1/purchase-orders/${id}/receipts`)
          .set(auth)
          .set('Idempotency-Key', k)
          .send(receipt)
      ).status,
    ).toBe(201)
    expect(
      (
        await request(app)
          .post(`/api/v1/purchase-orders/${id}/receipts`)
          .set(auth)
          .set('Idempotency-Key', k)
          .send(receipt)
      ).status,
    ).toBe(200)
    expect(
      (
        await request(app)
          .post(`/api/v1/purchase-orders/${id}/receipts`)
          .set(auth)
          .set('Idempotency-Key', crypto.randomUUID())
          .send(receipt)
      ).status,
    ).toBe(409)
    expect(await db.goodsReceipt.count({ where: { purchaseOrderId: id } })).toBe(1)
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id } })).status).toBe(
      'PARTIALLY_RECEIVED',
    )
    expect(
      (
        await request(app)
          .post(`/api/v1/purchase-orders/${id}/receipts`)
          .set(auth)
          .set('Idempotency-Key', crypto.randomUUID())
          .send({ reference: 'Delivery 2', items: [{ purchaseItemId: itemId, quantity: 2 }] })
      ).status,
    ).toBe(201)
    expect(
      (await db.inventoryBalance.findUniqueOrThrow({ where: { id: f.balance.id } })).onHand,
    ).toBe(15)
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id } })).status).toBe('RECEIVED')
  })
  it('serializes competing receipts so a purchase cannot be received twice', async () => {
    const f = await catalogFixture(1)
    const manager = await register('INVENTORY')
    const supplier = await db.supplier.create({
      data: { name: 'Concurrent supplier', email: 'supplier@example.com' },
    })
    const po = await request(app)
      .post('/api/v1/purchase-orders')
      .auth(manager.token, { type: 'bearer' })
      .send({
        supplierId: supplier.id,
        locationId: f.location.id,
        items: [{ variantId: f.variant.id, quantity: 2, unitCostMinor: 1000 }],
      })
    await request(app)
      .post(`/api/v1/purchase-orders/${po.body.data.id}/status`)
      .auth(manager.token, { type: 'bearer' })
      .send({ status: 'ORDERED' })
    const receive = () =>
      request(app)
        .post(`/api/v1/purchase-orders/${po.body.data.id}/receipts`)
        .auth(manager.token, { type: 'bearer' })
        .set('Idempotency-Key', crypto.randomUUID())
        .send({
          reference: 'Concurrent',
          items: [{ purchaseItemId: po.body.data.items[0].id, quantity: 2 }],
        })
    const results = await Promise.all([receive(), receive()])
    expect(results.map((r) => r.status).sort()).toEqual([201, 409])
    expect(
      (await db.inventoryBalance.findUniqueOrThrow({ where: { id: f.balance.id } })).onHand,
    ).toBe(3)
  })
})
