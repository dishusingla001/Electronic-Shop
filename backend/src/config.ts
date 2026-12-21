import 'dotenv/config'
import { z } from 'zod'
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z
    .string()
    .url()
    .refine((v) => /^postgres(ql)?:/.test(v), 'PostgreSQL URL required'),
  ACCESS_TOKEN_SECRET: z.string().min(32),
  ACCESS_TOKEN_ISSUER: z.string().min(1).default('brandmart-api'),
  ACCESS_TOKEN_AUDIENCE: z.string().min(1).default('brandmart-web'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(1800).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  RESERVATION_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
  SHIPPING_MINOR: z.coerce.number().int().min(0).max(10000000).default(0),
  STORE_CURRENCY: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .default('INR'),
  LOG_LEVEL: z.enum(['silent', 'error', 'warn', 'info', 'debug']).default('info'),
  AUTH_RATE_LIMIT: z.coerce.number().int().min(1).default(20),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  BRAVE_SEARCH_API_KEY: z.string().optional(),
  LLM_API_KEY: z.string().optional(),
  LLM_MODEL: z.string().optional(),
})
export function parseConfig(env: NodeJS.ProcessEnv) {
  const result = schema.safeParse(env)
  if (!result.success)
    throw new Error(
      `Invalid environment configuration: ${result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    )
  const origins = result.data.CORS_ORIGINS.split(',')
    .map((v) => v.trim())
    .filter(Boolean)
  for (const origin of origins) {
    const url = new URL(origin)
    if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol))
      throw new Error('CORS_ORIGINS must contain exact HTTP(S) origins')
    if (result.data.NODE_ENV === 'production' && url.protocol !== 'https:')
      throw new Error('Production CORS origins must use HTTPS')
  }
  if (!origins.length) throw new Error('At least one CORS origin is required')
  return {
    ...result.data,
    origins,
    MARKET_DAILY_RUN_LIMIT: z.coerce
      .number()
      .int()
      .min(1)
      .max(10000)
      .default(100)
      .parse(env.MARKET_DAILY_RUN_LIMIT),
    LLM_DAILY_CALL_LIMIT: z.coerce
      .number()
      .int()
      .min(1)
      .max(10000)
      .default(100)
      .parse(env.LLM_DAILY_CALL_LIMIT),
    OBSERVATION_MAX_AGE_HOURS: z.coerce
      .number()
      .int()
      .min(1)
      .max(8760)
      .default(48)
      .parse(env.OBSERVATION_MAX_AGE_HOURS),
  }
}
export const config = parseConfig(process.env)
