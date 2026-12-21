import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app, db, register, paidOrderFixture, checkoutFixture } from '../helpers.js'
describe('database-backed sales analytics', () => {
  it('reconciles settled totals, refunds and cost snapshots while excluding unpaid orders', async () => {
    const f = await paidOrderFixture(2, 10)
    await checkoutFixture(1, 10)
    await db.variant.update({
      where: { id: f.variant.id },
      data: { costMinor: 1n, priceMinor: 999999n },
    })
    const refund = await request(app)
      .post(`/api/v1/payments/${f.payment.id}/refunds`)
      .auth(f.sales.token, { type: 'bearer' })
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ amountMinor: 3000, reason: 'Partial refund' })
    expect(refund.status).toBe(201)
    const analyst = await register('ANALYST')
    const now = Date.now()
    const from = new Date(now - 60000).toISOString(),
      to = new Date(now + 60000).toISOString()
    const report = await request(app)
      .get('/api/v1/analytics/sales')
      .query({ from, to })
      .auth(analyst.token, { type: 'bearer' })
    expect(report.status).toBe(200)
    expect(report.body.data.source).toBe('DATABASE')
    expect(report.body.data.orderCount).toBe(1)
    expect(report.body.data.grossCollectionsMinor).toBe('23600')
    expect(report.body.data.refundsMinor).toBe('3000')
    expect(report.body.data.netCollectionsMinor).toBe('20600')
    expect(report.body.data.costOfGoodsMinor).toBe('12000')
    expect(report.body.data.merchandiseMarginBeforeRefundsMinor).toBe('8000')
    const products = await request(app)
      .get('/api/v1/analytics/products')
      .query({ from, to })
      .auth(analyst.token, { type: 'bearer' })
    expect(
      products.body.data.items.find((i: { variantId: string }) => i.variantId === f.variant.id)
        .units,
    ).toBe('2')
    expect(
      (await request(app).get('/api/v1/analytics/sales').auth(f.customer.token, { type: 'bearer' }))
        .status,
    ).toBe(403)
  })
  it('bounds report ranges and returns real inventory totals', async () => {
    const analyst = await register('ANALYST')
    expect(
      (
        await request(app)
          .get('/api/v1/analytics/sales')
          .query({ from: '2020-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z' })
          .auth(analyst.token, { type: 'bearer' })
      ).status,
    ).toBe(422)
    const inventory = await request(app)
      .get('/api/v1/analytics/inventory?threshold=15')
      .auth(analyst.token, { type: 'bearer' })
    expect(inventory.status).toBe(200)
    expect(BigInt(inventory.body.data.onHand)).toBeGreaterThan(0n)
    const customers = await request(app)
      .get('/api/v1/analytics/customers')
      .auth(analyst.token, { type: 'bearer' })
    expect(customers.status).toBe(200)
    expect(customers.body.data.purchasingCustomers).toBe(1)
  })
})
