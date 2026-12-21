import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app, db, register, catalogFixture } from '../helpers.js'
describe('transactional staff billing', () => {
  it('records stock, manual payment and an immutable invoice once', async () => {
    const f = await catalogFixture(5)
    const sales = await register('SALES')
    const k = crypto.randomUUID()
    const input = {
      customerName: 'Example walk-in',
      reference: `cash-${crypto.randomUUID()}`,
      items: [{ variantId: f.variant.id, quantity: 2 }],
    }
    const post = () =>
      request(app)
        .post('/api/v1/admin/sales')
        .auth(sales.token, { type: 'bearer' })
        .set('Idempotency-Key', k)
        .send(input)
    const first = await post()
    expect(first.status).toBe(201)
    expect(first.body.data.order.status).toBe('PAID')
    expect(first.body.data.order.customerName).toBe('Example walk-in')
    expect(first.body.data.order.invoice.totalMinor).toBe('23600')
    expect((await post()).status).toBe(200)
    expect(
      (await db.inventoryBalance.findUniqueOrThrow({ where: { id: f.balance.id } })).onHand,
    ).toBe(3)
    expect(await db.invoice.count({ where: { orderId: first.body.data.order.id } })).toBe(1)
    await expect(
      db.order.update({
        where: { id: first.body.data.order.id },
        data: { customerName: 'Rewritten' },
      }),
    ).rejects.toThrow()
    expect(JSON.stringify(first.body)).not.toContain('unitCostMinor')
  })
  it('rolls back a walk-in sale completely when stock is insufficient and denies customers', async () => {
    const f = await catalogFixture(1)
    const sales = await register('SALES')
    const before = await db.customer.count()
    const result = await request(app)
      .post('/api/v1/admin/sales')
      .auth(sales.token, { type: 'bearer' })
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        customerName: 'Not committed',
        reference: `cash-${crypto.randomUUID()}`,
        items: [{ variantId: f.variant.id, quantity: 2 }],
      })
    expect(result.status).toBe(409)
    expect(await db.customer.count()).toBe(before)
    expect(
      (await db.inventoryBalance.findUniqueOrThrow({ where: { id: f.balance.id } })).reserved,
    ).toBe(0)
    expect(await db.orderItem.count({ where: { variantId: f.variant.id } })).toBe(0)
    const customer = await register()
    expect(
      (
        await request(app)
          .post('/api/v1/admin/sales')
          .auth(customer.token, { type: 'bearer' })
          .send({})
      ).status,
    ).toBe(403)
  })
})
