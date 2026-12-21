import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app, db, register, checkoutFixture } from '../helpers.js'
import { PostgresRateLimitStore } from '../../src/modules/auth/rate-store.js'
import { safeUrl } from '../../src/lib/common.js'
describe('cross-module security and concurrency boundaries', () => {
  it('shares authentication rate counters across store instances and resets expired windows', async () => {
    const prefix = `limit-${crypto.randomUUID()}`
    const a = new PostgresRateLimitStore(prefix),
      b = new PostgresRateLimitStore(prefix)
    expect((await a.increment('example-client')).totalHits).toBe(1)
    expect((await b.increment('example-client')).totalHits).toBe(2)
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => (i % 2 ? a : b).increment('example-client')),
    )
    expect(results.map((r) => r.totalHits).sort((x, y) => x - y)).toEqual([3, 4, 5, 6, 7, 8, 9, 10])
    const stored = await db.rateLimitBucket.findFirstOrThrow({
      where: { key: { startsWith: prefix } },
    })
    expect(stored.key).not.toContain('example-client')
    await db.rateLimitBucket.update({
      where: { key: stored.key },
      data: { resetAt: new Date(Date.now() - 1000) },
    })
    expect((await a.increment('example-client')).totalHits).toBe(1)
  })
  it('revokes a refresh-token family when the same token is used concurrently', async () => {
    const a = await register()
    const refresh = () =>
      request(app)
        .post('/api/v1/auth/refresh')
        .set('Origin', 'http://localhost:5173')
        .set('Cookie', a.cookie)
    const results = await Promise.all([refresh(), refresh()])
    expect(results.map((r) => r.status).sort()).toEqual([200, 401])
    const granted = results.find((r) => r.status === 200)!
    expect(
      (
        await request(app)
          .get('/api/v1/auth/me')
          .auth(granted.body.data.accessToken, { type: 'bearer' })
      ).status,
    ).toBe(401)
  })
  it('rechecks permissions on idempotent staff payment-intent replays', async () => {
    const f = await checkoutFixture()
    const sales = await register('SALES')
    const k = crypto.randomUUID()
    const input = { orderId: f.order.id, provider: 'MANUAL' }
    expect(
      (
        await request(app)
          .post('/api/v1/payments/intents')
          .auth(sales.token, { type: 'bearer' })
          .set('Idempotency-Key', k)
          .send(input)
      ).status,
    ).toBe(201)
    const role = await db.role.findUniqueOrThrow({ where: { key: 'SALES' } })
    await db.userRole.delete({
      where: { userId_roleId: { userId: sales.user.id, roleId: role.id } },
    })
    expect(
      (
        await request(app)
          .post('/api/v1/payments/intents')
          .auth(sales.token, { type: 'bearer' })
          .set('Idempotency-Key', k)
          .send(input)
      ).status,
    ).toBe(404)
  })
  it('returns safe JSON errors and rejects credential-bearing source URLs', async () => {
    const response = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{')
    expect(response.status).toBe(400)
    expect(response.body.error.code).toBe('INVALID_JSON')
    expect(response.body.error.requestId).toBeTruthy()
    expect(JSON.stringify(response.body)).not.toContain('stack')
    expect(() => safeUrl('https://example.com/feed?api_key=sensitive')).toThrow()
    expect(() => safeUrl('https://foo.localhost/feed')).toThrow()
  })
})
