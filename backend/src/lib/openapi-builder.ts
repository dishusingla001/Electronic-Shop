import { z } from 'zod'
import type { RouteSpec } from './api.js'
import { config } from '../config.js'
import { cookieName } from '../modules/auth/security.js'
function bodySchema(route: RouteSpec) {
  const schema = z.toJSONSchema(route.body!, {
    target: 'openapi-3.0',
    io: 'input',
    unrepresentable: 'any',
  })
  if (route.method === 'patch') {
    const properties = (schema as { properties?: Record<string, Record<string, unknown>> })
      .properties
    for (const property of Object.values(properties || {})) delete property.default
  }
  return schema
}
export function buildOpenApi(routes: RouteSpec[]) {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const route of routes) {
    const path = `/api/v1${route.path.replace(/:([a-zA-Z]+)/g, '{$1}')}`
    const parameters: Record<string, unknown>[] = [...route.path.matchAll(/:([a-zA-Z]+)/g)].map(
      (m) => ({
        name: m[1],
        in: 'path',
        required: true,
        schema: { type: 'string', format: 'uuid' },
      }),
    )
    if (route.query) {
      const schema = z.toJSONSchema(route.query, {
        target: 'openapi-3.0',
        io: 'input',
        unrepresentable: 'any',
      }) as { properties?: Record<string, unknown>; required?: string[] }
      for (const [name, value] of Object.entries(schema.properties || {}))
        parameters.push({
          name,
          in: 'query',
          required: schema.required?.includes(name) || false,
          schema: value,
        })
    }
    if (route.summary.includes('Idempotency-Key'))
      parameters.push({
        name: 'Idempotency-Key',
        in: 'header',
        required: true,
        schema: { type: 'string', minLength: 8, maxLength: 128, pattern: '^[a-zA-Z0-9_-]+$' },
      })
    const cookieAuth = ['/auth/refresh', '/auth/logout'].includes(route.path)
    const webhook = route.path === '/webhooks/stripe'
    if (cookieAuth)
      parameters.push({
        name: 'Origin',
        in: 'header',
        required: true,
        schema: { type: 'string', enum: config.origins },
      })
    const successStatus = route.status || 200
    const success = {
      description:
        successStatus === 204
          ? 'Completed with no response body.'
          : 'Success. Stored integer minor-unit monetary values serialize as decimal strings.',
      ...(successStatus !== 204
        ? {
            content: {
              'application/json': {
                schema: { type: 'object', properties: { data: {}, meta: { type: 'object' } } },
              },
            },
          }
        : {}),
    }
    const error = {
      description: 'Structured API error; see the code and requestId.',
      content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorEnvelope' } } },
    }
    paths[path] ??= {}
    paths[path][route.method] = {
      operationId: `${route.method}_${path.replace(/[^a-zA-Z0-9]+/g, '_')}`,
      summary: route.summary,
      tags: [route.tag],
      ...(route.permission ? { 'x-permission': route.permission } : {}),
      security: webhook
        ? [{ stripeSignature: [] }]
        : cookieAuth
          ? [{ refreshCookie: [] }]
          : route.auth || route.permission
            ? [{ bearerAuth: [] }]
            : [],
      parameters,
      ...(route.body
        ? {
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: bodySchema(route),
                },
              },
            },
          }
        : webhook
          ? {
              requestBody: {
                required: true,
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      description:
                        'Unmodified raw Stripe event JSON. Never parse/re-encode it before signature verification.',
                    },
                  },
                },
              },
            }
          : {}),
      responses: {
        [successStatus]: success,
        400: error,
        401: error,
        403: error,
        404: error,
        409: error,
        413: error,
        422: error,
        429: error,
        500: error,
        503: error,
      },
    }
  }
  paths['/health/live'] = {
    get: {
      summary: 'Process liveness',
      tags: ['Operations'],
      security: [],
      responses: { 200: { description: 'The process is responding.' } },
    },
  }
  paths['/health/ready'] = {
    get: {
      summary: 'Database readiness',
      tags: ['Operations'],
      security: [],
      responses: {
        200: { description: 'Database connection is ready.' },
        503: { description: 'Database unavailable.' },
      },
    },
  }
  return {
    openapi: '3.0.3',
    info: {
      title: 'BrandMart API',
      version: '1.0.0',
      description:
        'PostgreSQL-backed retail API. Amounts ending in Minor are integer minor units serialized as decimal strings. Mutation schemas reject unknown fields. Refresh/logout require the configured HttpOnly cookie and an allowlisted Origin. Payment, stock, purchase receiving, checkout, billing and research commands declare their required Idempotency-Key header. Provider functionality fails closed when credentials are missing. Research responses disclose their actual provenance.',
    },
    servers: [{ url: '/' }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        refreshCookie: { type: 'apiKey', in: 'cookie', name: cookieName },
        stripeSignature: { type: 'apiKey', in: 'header', name: 'Stripe-Signature' },
      },
      schemas: {
        ErrorEnvelope: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message', 'requestId'],
              properties: {
                code: { type: 'string' },
                message: { type: 'string' },
                requestId: { type: 'string' },
                details: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { path: { type: 'string' }, message: { type: 'string' } },
                  },
                },
              },
            },
          },
        },
      },
    },
    paths,
  }
}
