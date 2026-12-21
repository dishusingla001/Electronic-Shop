import { describe, it, expect } from 'vitest'
import request from 'supertest'
import { app, register, catalogFixture } from '../helpers.js'
import { explain } from '../../src/modules/recommendations/llm.js'
describe('recommendations and optional LLM boundary', () => {
  it('uses real in-stock products and identifies rule-based results accurately', async () => {
    const f = await catalogFixture(4)
    await catalogFixture(0)
    const results = await request(app).get(`/api/v1/recommendations?categoryId=${f.category.id}`)
    expect(results.status).toBe(200)
    expect(results.body.data.method).toBe('RULE_BASED')
    expect(results.body.data.personalized).toBe(false)
    expect(results.body.data.items[0].product.id).toBe(f.product.id)
    expect(JSON.stringify(results.body)).not.toContain('costMinor')
    const analyst = await register('ANALYST')
    const admin = await request(app)
      .get('/api/v1/admin/recommendations')
      .auth(analyst.token, { type: 'bearer' })
    expect(
      admin.body.data.items.some((i: { variantId: string }) => i.variantId === f.variant.id),
    ).toBe(true)
    expect(
      (
        await request(app)
          .post('/api/v1/recommendations/explain')
          .auth(analyst.token, { type: 'bearer' })
          .send({ goal: 'Music at home', variantIds: [f.variant.id] })
      ).status,
    ).toBe(503)
  })
  it('validates provider output against the actual shortlist and never accepts invented products', async () => {
    const f = await catalogFixture()
    const candidates = [
      {
        id: f.variant.id,
        name: 'Example',
        variantName: 'Standard',
        priceMinor: '10000',
        currency: 'INR',
        available: 4,
      },
    ]
    const valid = await explain('A thoughtful choice', candidates, {
      explain: async () => ({
        items: [{ variantId: f.variant.id, reason: 'Available in the catalog.' }],
        caveats: [],
      }),
    })
    expect(valid.method).toBe('LLM_EXPLANATION')
    await expect(
      explain('A thoughtful choice', candidates, {
        explain: async () => ({
          items: [{ variantId: crypto.randomUUID(), reason: 'Invented' }],
          caveats: [],
        }),
      }),
    ).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT' })
  })
})
