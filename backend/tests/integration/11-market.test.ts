import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app, db, register, catalogFixture } from '../helpers.js'
import { config } from '../../src/config.js'
import { processResearch } from '../../src/modules/market/service.js'
describe('market intelligence and source tracking', () => {
  it('fails closed without search configuration and enforces staff permissions', async () => {
    const analyst = await register('ANALYST')
    const body = { query: 'New electronics launches', region: 'IN' }
    expect(
      (
        await request(app)
          .post('/api/v1/market/research')
          .auth(analyst.token, { type: 'bearer' })
          .set('Idempotency-Key', crypto.randomUUID())
          .send(body)
      ).status,
    ).toBe(503)
    const customer = await register()
    expect(
      (await request(app).get('/api/v1/market/sources').auth(customer.token, { type: 'bearer' }))
        .status,
    ).toBe(403)
  })
  it('retains actual source URLs, snippets, retrieval timestamps and idempotent report output', async () => {
    const analyst = await register('ANALYST')
    const run = await db.researchRun.create({
      data: { userId: analyst.user.id, query: 'Product launches', region: 'IN', provider: 'BRAVE' },
    })
    await processResearch(run.id, {
      search: async () => [
        {
          url: 'https://manufacturer.example/launch',
          title: '<b>Official announcement</b>',
          excerpt: 'A sourced announcement excerpt.',
        },
        { url: 'http://127.0.0.1/private', title: 'Rejected', excerpt: 'Not retained' },
      ],
    })
    await processResearch(run.id, {
      search: async () => {
        throw Error('Completed research must not call the provider twice')
      },
    })
    const report = await request(app)
      .get(`/api/v1/market/research/${run.id}`)
      .auth(analyst.token, { type: 'bearer' })
    expect(report.status).toBe(200)
    expect(report.body.data.status).toBe('COMPLETED')
    expect(report.body.data.evidence).toHaveLength(1)
    expect(report.body.data.evidence[0].source.url).toBe('https://manufacturer.example/launch')
    expect(report.body.data.evidence[0].title).toBe('Official announcement')
    expect(report.body.data.evidence[0].retrievedAt).toBeTruthy()
    expect(report.body.data.evidenceVerification).toBe('SEARCH_RESULT_SNIPPETS_ONLY')
    expect(
      (
        await request(app)
          .get(`/api/v1/market/research/${run.id}/report`)
          .auth(analyst.token, { type: 'bearer' })
      ).headers['content-disposition'],
    ).toContain('attachment')
  })
  it('compares only fresh new-condition offers in the same currency and records manual provenance', async () => {
    const f = await catalogFixture()
    const analyst = await register('ANALYST')
    const source = await request(app)
      .post('/api/v1/market/sources')
      .auth(analyst.token, { type: 'bearer' })
      .send({ name: 'Example retailer', url: 'https://retailer.example/', kind: 'RETAILER' })
    expect(source.status).toBe(201)
    const input = {
      sourceId: source.body.data.id,
      variantId: f.variant.id,
      title: 'Observed offer',
      priceMinor: 9000,
      currency: 'INR',
      region: 'IN',
      condition: 'NEW',
      evidenceUrl: 'https://retailer.example/product',
      observedAt: new Date().toISOString(),
    }
    const added = await request(app)
      .post('/api/v1/market/observations')
      .auth(analyst.token, { type: 'bearer' })
      .send(input)
    expect(added.status).toBe(201)
    expect(added.body.data.provenance).toBe('MANUAL_IMPORT')
    await request(app)
      .post('/api/v1/market/observations')
      .auth(analyst.token, { type: 'bearer' })
      .send({ ...input, priceMinor: 100, condition: 'USED' })
    const comparison = await request(app)
      .get(`/api/v1/market/competitors?q=${encodeURIComponent(f.product.name)}`)
      .auth(analyst.token, { type: 'bearer' })
    expect(comparison.body.data[0].lowestObservedMinor).toBe('9000')
    expect(comparison.body.data[0].observations).toHaveLength(1)
    expect(
      (
        await request(app)
          .post('/api/v1/market/observations')
          .auth(analyst.token, { type: 'bearer' })
          .send({ ...input, evidenceUrl: 'https://another.example/product' })
      ).status,
    ).toBe(422)
    await expect(
      db.marketObservation.update({ where: { id: added.body.data.id }, data: { priceMinor: 1n } }),
    ).rejects.toThrow()
  })
  it('queues configured research once and imports clearly sourced launches and index series', async () => {
    const analyst = await register('ANALYST')
    const old = config.BRAVE_SEARCH_API_KEY
    config.BRAVE_SEARCH_API_KEY = process.env.TEST_STRIPE_WEBHOOK_SECRET
    try {
      const k = crypto.randomUUID()
      const run = () =>
        request(app)
          .post('/api/v1/market/research')
          .auth(analyst.token, { type: 'bearer' })
          .set('Idempotency-Key', k)
          .send({ query: 'Upcoming laptops', region: 'IN', kind: 'UPCOMING_PRODUCTS' })
      expect((await run()).status).toBe(202)
      expect((await run()).status).toBe(200)
      const source = await db.marketSource.create({
        data: { name: 'Source data', url: 'https://data.example/', kind: 'MANUAL_FEED' },
      })
      const launch = await request(app)
        .post('/api/v1/market/launches')
        .auth(analyst.token, { type: 'bearer' })
        .send({
          sourceId: source.id,
          name: 'Example launch',
          brandName: 'Example brand',
          model: 'Model 1',
          region: 'IN',
          status: 'UNCONFIRMED',
          evidenceUrl: 'https://data.example/launch',
        })
      expect(launch.status).toBe(201)
      expect(launch.body.data.provenance).toBe('MANUAL_IMPORT')
      const signal = {
        sourceId: source.id,
        term: 'laptops',
        region: 'IN',
        normalizationKey: 'source-series-1',
        indexValue: 65,
        periodStart: '2026-11-01T00:00:00Z',
        periodEnd: '2026-12-01T00:00:00Z',
        observedAt: new Date().toISOString(),
        evidenceUrl: 'https://data.example/trends',
      }
      expect(
        (
          await request(app)
            .post('/api/v1/market/trends')
            .auth(analyst.token, { type: 'bearer' })
            .send(signal)
        ).status,
      ).toBe(201)
      expect(
        (
          await request(app)
            .post('/api/v1/market/trends')
            .auth(analyst.token, { type: 'bearer' })
            .send({ ...signal, indexValue: 101 })
        ).status,
      ).toBe(422)
    } finally {
      config.BRAVE_SEARCH_API_KEY = old
    }
  })
})
