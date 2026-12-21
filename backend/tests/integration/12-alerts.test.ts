import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app, db, register, catalogFixture } from '../helpers.js'
import { evaluateAlerts } from '../../src/modules/alerts/service.js'
describe('alert evaluation and lifecycle', () => {
  it('deduplicates low-stock alerts, keeps acknowledgements active, resolves recovery and rearms', async () => {
    const f = await catalogFixture(4)
    const manager = await register('INVENTORY')
    const created = await request(app)
      .post('/api/v1/alert-rules')
      .auth(manager.token, { type: 'bearer' })
      .send({ name: 'Watch this SKU', type: 'LOW_STOCK', variantId: f.variant.id, threshold: 5 })
    expect(created.status).toBe(201)
    expect((await evaluateAlerts()).created).toBe(1)
    expect((await evaluateAlerts()).created).toBe(0)
    const alert = await db.alert.findFirstOrThrow({
      where: { ruleId: created.body.data.id, status: 'OPEN' },
    })
    expect(
      (
        await request(app)
          .patch(`/api/v1/alerts/${alert.id}`)
          .auth(manager.token, { type: 'bearer' })
          .send({ status: 'ACKNOWLEDGED' })
      ).status,
    ).toBe(200)
    expect((await evaluateAlerts()).created).toBe(0)
    await db.inventoryBalance.update({ where: { id: f.balance.id }, data: { onHand: 8 } })
    expect((await evaluateAlerts()).resolved).toBe(1)
    await db.inventoryBalance.update({ where: { id: f.balance.id }, data: { onHand: 3 } })
    expect((await evaluateAlerts()).created).toBe(1)
    expect(await db.alert.count({ where: { ruleId: created.body.data.id } })).toBe(2)
    const customer = await register()
    expect(
      (await request(app).get('/api/v1/alerts').auth(customer.token, { type: 'bearer' })).status,
    ).toBe(403)
  })
  it('uses the latest source offer in the correct region, condition and currency', async () => {
    const f = await catalogFixture()
    const analyst = await register('ANALYST')
    const source = await db.marketSource.create({
      data: { name: 'Example retailer', url: 'https://price.example/', kind: 'RETAILER' },
    })
    const rule = await request(app)
      .post('/api/v1/alert-rules')
      .auth(analyst.token, { type: 'bearer' })
      .send({
        name: 'Price watch',
        type: 'PRICE_BELOW',
        variantId: f.variant.id,
        threshold: 9000,
        currency: 'INR',
        region: 'IN',
      })
    expect(rule.status).toBe(201)
    const base = {
      sourceId: source.id,
      variantId: f.variant.id,
      title: 'Observed product',
      currency: 'INR',
      region: 'IN',
      condition: 'NEW',
      evidenceUrl: 'https://price.example/product',
      provenance: 'MANUAL_IMPORT',
    }
    await db.marketObservation.create({
      data: { ...base, priceMinor: 8000n, observedAt: new Date(Date.now() - 60000) },
    })
    await db.marketObservation.create({
      data: { ...base, priceMinor: 11000n, observedAt: new Date() },
    })
    await evaluateAlerts()
    expect(await db.alert.count({ where: { ruleId: rule.body.data.id } })).toBe(0)
    await db.marketObservation.create({
      data: { ...base, priceMinor: 8500n, observedAt: new Date(Date.now() + 1000) },
    })
    await evaluateAlerts()
    expect(await db.alert.count({ where: { ruleId: rule.body.data.id, status: 'OPEN' } })).toBe(1)
  })
  it('stores timezone-aware instants consistently with the database clock', async () => {
    const account = await register()
    const rows = await db.$queryRaw<
      { createdAt: Date; now: Date }[]
    >`SELECT "createdAt",now() AS now FROM "User" WHERE id=${account.user.id}::uuid`
    expect(Math.abs(rows[0].now.getTime() - rows[0].createdAt.getTime())).toBeLessThan(10000)
  })
})
