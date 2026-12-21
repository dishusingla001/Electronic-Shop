import { describe, it, expect, vi, afterEach } from 'vitest'
import request from 'supertest'
import { app, register, catalogFixture } from '../helpers.js'
import { config } from '../../src/config.js'
import { braveProvider, boundedJson } from '../../src/modules/market/provider.js'
afterEach(() => vi.unstubAllGlobals())
describe('API and provider contracts', () => {
  it('uses the configured SDK contract and enforces a durable LLM request quota', async () => {
    const old = {
      key: config.LLM_API_KEY,
      model: config.LLM_MODEL,
      limit: config.LLM_DAILY_CALL_LIMIT,
    }
    config.LLM_API_KEY = process.env.TEST_STRIPE_WEBHOOK_SECRET
    config.LLM_MODEL = 'test-model'
    config.LLM_DAILY_CALL_LIMIT = 1
    try {
      const f = await catalogFixture()
      const analyst = await register('ANALYST')
      const output = {
        items: [
          {
            variantId: f.variant.id,
            reason: 'The supplied catalog lists this variant as available.',
          },
        ],
        caveats: ['No additional specifications were inferred.'],
      }
      const fake = vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              id: 'response-test',
              object: 'response',
              created_at: Math.floor(Date.now() / 1000),
              status: 'completed',
              error: null,
              incomplete_details: null,
              model: 'test-model',
              output: [
                {
                  id: 'message-test',
                  type: 'message',
                  status: 'completed',
                  role: 'assistant',
                  content: [{ type: 'output_text', text: JSON.stringify(output), annotations: [] }],
                },
              ],
              tools: [],
              parallel_tool_calls: false,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      )
      vi.stubGlobal('fetch', fake)
      const post = () =>
        request(app)
          .post('/api/v1/recommendations/explain')
          .auth(analyst.token, { type: 'bearer' })
          .send({ goal: 'An everyday choice', variantIds: [f.variant.id] })
      const first = await post()
      expect(first.status).toBe(200)
      expect(first.body.data.method).toBe('LLM_EXPLANATION')
      expect(first.body.data.items[0].variantId).toBe(f.variant.id)
      expect((await post()).status).toBe(429)
      expect(fake).toHaveBeenCalledTimes(1)
    } finally {
      config.LLM_API_KEY = old.key
      config.LLM_MODEL = old.model
      config.LLM_DAILY_CALL_LIMIT = old.limit
    }
  })
  it('documents headers, permission boundaries, strict inputs and cookie/webhook authentication', async () => {
    const response = await request(app).get('/api/openapi.json')
    expect(response.status).toBe(200)
    const spec = response.body
    expect(
      spec.paths['/api/v1/orders'].post.parameters.some(
        (p: { name: string; required: boolean }) => p.name === 'Idempotency-Key' && p.required,
      ),
    ).toBe(true)
    expect(spec.paths['/api/v1/admin/sales'].post['x-permission']).toBe('payments:manage')
    expect(spec.paths['/api/v1/auth/refresh'].post.security).toEqual([{ refreshCookie: [] }])
    expect(spec.paths['/api/v1/webhooks/stripe'].post.security).toEqual([{ stripeSignature: [] }])
    expect(
      spec.paths['/api/v1/auth/register'].post.requestBody.content['application/json'].schema
        .additionalProperties,
    ).toBe(false)
    expect(spec.components.schemas.ErrorEnvelope).toBeTruthy()
  })
  it('calls only the configured fixed search endpoint and validates its response contract', async () => {
    const old = config.BRAVE_SEARCH_API_KEY
    config.BRAVE_SEARCH_API_KEY = process.env.TEST_STRIPE_WEBHOOK_SECRET
    try {
      const fake = vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              web: {
                results: [
                  {
                    title: '<b>New device</b>',
                    url: 'https://source.example/device',
                    description: 'A retained source excerpt.',
                  },
                  {
                    title: 'Rejected URL',
                    url: 'http://localhost/private',
                    description: 'Not retained',
                  },
                ],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      )
      vi.stubGlobal('fetch', fake)
      const result = await braveProvider().search('New device', 'IN')
      expect(result).toHaveLength(1)
      expect(result[0].title).toBe('New device')
      const [url, options] = fake.mock.calls[0] as unknown as [URL, RequestInit]
      expect(url.origin).toBe('https://api.search.brave.com')
      expect(url.searchParams.get('country')).toBe('IN')
      expect(options.redirect).toBe('error')
      expect((options.headers as Record<string, string>)['X-Subscription-Token']).toBe(
        config.BRAVE_SEARCH_API_KEY,
      )
    } finally {
      config.BRAVE_SEARCH_API_KEY = old
    }
  })
  it('bounds provider response size before parsing untrusted data', async () => {
    await expect(boundedJson(new Response('x'.repeat(200)), 100)).rejects.toMatchObject({
      code: 'PROVIDER_RESPONSE_TOO_LARGE',
    })
    await expect(boundedJson(new Response('not json'))).rejects.toMatchObject({
      code: 'INVALID_PROVIDER_RESPONSE',
    })
  })
})
