import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import { pinoHttp } from 'pino-http'
import { randomUUID } from 'node:crypto'
import { rateLimit } from 'express-rate-limit'
import swaggerUi from 'swagger-ui-express'
import { config } from './config.js'
import { db } from './lib/db.js'
import { logger } from './lib/logger.js'
import { AppError, errorHandler } from './lib/errors.js'
import { openApi } from './lib/api.js'
import { apiRouter } from './modules/index.js'
import { webhookRouter } from './modules/payments/webhook.js'
export function createApp() {
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', config.TRUST_PROXY_HOPS)
  app.set('json replacer', (_key: string, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value,
  )
  app.use((req, res, next) => {
    req.requestId = randomUUID()
    res.set('X-Request-Id', req.requestId)
    next()
  })
  app.use(helmet())
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || config.origins.includes(origin)) callback(null, true)
        else callback(new AppError(403, 'ORIGIN_REJECTED', 'This origin is not allowed.'))
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    }),
  )
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).requestId,
      serializers: {
        req: (req) => ({ id: req.id, method: req.method, path: req.url?.split('?')[0] }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
      autoLogging: config.NODE_ENV !== 'test',
    }),
  )
  app.use(
    rateLimit({
      windowMs: 60000,
      limit: config.NODE_ENV === 'test' ? 10000 : 300,
      handler: (req, res) =>
        res.status(429).json({
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many requests. Try again later.',
            requestId: req.requestId,
          },
        }),
      standardHeaders: 'draft-8',
      legacyHeaders: false,
    }),
  )
  app.use('/api/v1/webhooks/stripe', express.raw({ type: 'application/json', limit: '256kb' }))
  app.use('/api/v1', webhookRouter)
  app.use(express.json({ limit: '256kb' }))
  app.use(cookieParser())
  app.get('/health/live', (_req, res) => res.json({ status: 'ok', service: 'brandmart-api' }))
  app.get('/health/ready', async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`
      res.json({ status: 'ready' })
    } catch {
      throw new AppError(503, 'DATABASE_UNAVAILABLE', 'The database is not ready.')
    }
  })
  app.get('/api/openapi.json', (_req, res) => res.json(openApi()))
  app.use(
    '/api/docs',
    swaggerUi.serve,
    swaggerUi.setup(undefined, {
      swaggerOptions: { url: '/api/openapi.json' },
      customSiteTitle: 'BrandMart API',
    }),
  )
  app.use('/api/v1', (_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })
  app.use('/api/v1', apiRouter)
  app.use((_req, _res, next) =>
    next(new AppError(404, 'NOT_FOUND', 'This endpoint does not exist.')),
  )
  app.use(errorHandler)
  return app
}
