import { createHmac } from 'node:crypto'
import type { Store, Options, IncrementResponse } from 'express-rate-limit'
import { db } from '../../lib/db.js'
import { config } from '../../config.js'
export class PostgresRateLimitStore implements Store {
  localKeys = false
  constructor(
    public prefix: string,
    private windowMs = 900000,
  ) {}
  init(options: Options) {
    this.windowMs = options.windowMs
  }
  private bucket(client: string) {
    return `${this.prefix}:${createHmac('sha256', config.ACCESS_TOKEN_SECRET).update(client).digest('hex')}`
  }
  async increment(client: string): Promise<IncrementResponse> {
    const key = this.bucket(client)
    const rows = await db.$queryRaw<
      { totalHits: number; resetTime: Date }[]
    >`INSERT INTO "RateLimitBucket" (key,hits,"resetAt") VALUES (${key},1,now()+(${this.windowMs}::integer * INTERVAL '1 millisecond')) ON CONFLICT (key) DO UPDATE SET hits=CASE WHEN "RateLimitBucket"."resetAt"<=now() THEN 1 ELSE "RateLimitBucket".hits+1 END,"resetAt"=CASE WHEN "RateLimitBucket"."resetAt"<=now() THEN now()+(${this.windowMs}::integer * INTERVAL '1 millisecond') ELSE "RateLimitBucket"."resetAt" END RETURNING hits AS "totalHits","resetAt" AS "resetTime"`
    return rows[0]
  }
  async decrement(client: string) {
    await db.rateLimitBucket.updateMany({
      where: { key: this.bucket(client), hits: { gt: 0 } },
      data: { hits: { decrement: 1 } },
    })
  }
  async resetKey(client: string) {
    await db.rateLimitBucket.deleteMany({ where: { key: this.bucket(client) } })
  }
}
