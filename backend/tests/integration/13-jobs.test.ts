import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app, db, register, paidOrderFixture } from '../helpers.js'
import { claimJob, runJob } from '../../src/modules/jobs/service.js'
import { AppError } from '../../src/lib/errors.js'
async function queuedResearch() {
  const analyst = await register('ANALYST')
  const research = await db.researchRun.create({
    data: {
      userId: analyst.user.id,
      query: 'Research queue test',
      region: 'IN',
      provider: 'BRAVE',
    },
  })
  const job = await db.job.create({
    data: {
      kind: 'MARKET_RESEARCH',
      resourceId: research.id,
      payload: { researchId: research.id },
    },
  })
  return { analyst, research, job }
}
describe('durable workers and recoverable jobs', () => {
  it('claims work exclusively and commits source-backed output once', async () => {
    const f = await queuedResearch()
    const claims = await Promise.all([claimJob('worker-a'), claimJob('worker-b')])
    expect(claims.filter(Boolean)).toHaveLength(1)
    const job = claims.find(Boolean)!
    const result = await runJob(job, job.lockedBy!, {
      search: {
        search: async () => [
          {
            title: 'Retained source',
            url: 'https://worker.example/research',
            excerpt: 'A search result used by a test provider.',
          },
        ],
      },
    })
    expect(result.completed).toBe(true)
    expect((await db.job.findUniqueOrThrow({ where: { id: f.job.id } })).status).toBe('COMPLETED')
    expect(await db.researchEvidence.count({ where: { researchId: f.research.id } })).toBe(1)
  })
  it('recovers an expired lease without allowing an old worker to overwrite ownership', async () => {
    const f = await queuedResearch()
    const old = await claimJob('old-worker')
    expect(old?.id).toBe(f.job.id)
    await db.job.update({
      where: { id: old!.id },
      data: { leaseUntil: new Date(Date.now() - 1000) },
    })
    const current = await claimJob('new-worker')
    expect(current?.id).toBe(f.job.id)
    const ignored = await runJob(old!, 'old-worker', {
      search: {
        search: async () => {
          throw Error('A stale worker must not execute')
        },
      },
    })
    expect(ignored.leaseLost).toBe(true)
    expect(
      (await runJob(current!, 'new-worker', { search: { search: async () => [] } })).completed,
    ).toBe(true)
  })
  it('retries transient failures, then records a sanitized terminal alert', async () => {
    const f = await queuedResearch()
    for (let attempt = 1; attempt <= 3; attempt++) {
      await db.job.update({
        where: { id: f.job.id },
        data: { nextRunAt: new Date(Date.now() - 1000) },
      })
      const job = await claimJob('retry-worker')
      expect(job?.id).toBe(f.job.id)
      await runJob(job!, 'retry-worker', {
        search: {
          search: async () => {
            throw new AppError(503, 'SEARCH_UNAVAILABLE', 'Provider detail is not persisted')
          },
        },
      })
    }
    const failed = await db.job.findUniqueOrThrow({ where: { id: f.job.id } })
    expect(failed.status).toBe('FAILED')
    expect(failed.lastError).toBe('SEARCH_UNAVAILABLE')
    expect((await db.researchRun.findUniqueOrThrow({ where: { id: f.research.id } })).status).toBe(
      'FAILED',
    )
    expect(await db.alert.count({ where: { entityKey: `job:${f.job.id}` } })).toBe(1)
  })
  it('settles a queued provider refund once and issues a single credit note', async () => {
    const f = await paidOrderFixture()
    await db.payment.update({
      where: { id: f.payment.id },
      data: { provider: 'STRIPE', providerReference: `pi_${crypto.randomUUID()}` },
    })
    const allocation = await request(app)
      .post(`/api/v1/payments/${f.payment.id}/refunds`)
      .auth(f.sales.token, { type: 'bearer' })
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ amountMinor: 2000, reason: 'Approved provider refund' })
    expect(allocation.status).toBe(201)
    const job = await claimJob('refund-worker')
    expect(job?.kind).toBe('STRIPE_REFUND')
    const result = await runJob(job!, 'refund-worker', {
      refund: {
        refund: async (record) => ({
          id: `re_${record.id}`,
          amountMinor: record.amountMinor,
          currency: record.payment.currency,
          paymentReference: record.payment.providerReference!,
          status: 'succeeded',
        }),
      },
    })
    expect(result.completed).toBe(true)
    expect(
      (await db.refund.findUniqueOrThrow({ where: { id: allocation.body.data.refund.id } })).status,
    ).toBe('SUCCEEDED')
    expect(await db.creditNote.count({ where: { refundId: allocation.body.data.refund.id } })).toBe(
      1,
    )
  })
})
