import { Router } from 'express'
import { JobStatus, Prisma } from '@prisma/client'
import { z } from 'zod'
import { db, transaction } from '../../lib/db.js'
import { audit, idParam, pageQuery, paged, pagination, send } from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
import { AppError } from '../../lib/errors.js'
import { config } from '../../config.js'
export const jobsRouter = Router()
const query = pageQuery
  .extend({
    status: z.nativeEnum(JobStatus).optional(),
    kind: z.enum(['MARKET_RESEARCH', 'STRIPE_REFUND']).optional(),
  })
  .strict()
endpoint(
  jobsRouter,
  {
    method: 'get',
    path: '/jobs',
    tag: 'Operations',
    summary: 'Inspect durable job status and sanitized error codes',
    permission: 'jobs:manage',
    query,
  },
  async (req, res) => {
    const q = query.parse(req.query)
    const where: Prisma.JobWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
    }
    const [data, total] = await db.$transaction([
      db.job.findMany({
        where,
        ...pagination(q),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.job.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  jobsRouter,
  {
    method: 'post',
    path: '/jobs/:id/retry',
    tag: 'Operations',
    summary: 'Requeue a failed job; provider safety checks still apply',
    permission: 'jobs:manage',
  },
  async (req, res) => {
    const id = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const job = await tx.job.findUniqueOrThrow({ where: { id } })
        if (job.status !== 'FAILED')
          throw new AppError(409, 'JOB_NOT_FAILED', 'Only failed jobs can be explicitly requeued.')
        const updated = await tx.job.update({
          where: { id },
          data: {
            status: 'PENDING',
            attempts: 0,
            leaseUntil: null,
            lockedBy: null,
            lastError: null,
            nextRunAt: new Date(),
          },
        })
        await audit(tx, req, 'job.requeued', 'Job', id)
        return updated
      }),
    )
  },
)
endpoint(
  jobsRouter,
  {
    method: 'get',
    path: '/integrations/status',
    tag: 'Operations',
    summary: 'Report configuration flags without exposing secrets',
    permission: 'jobs:manage',
  },
  async (_req, res) =>
    send(res, {
      stripe: !!config.STRIPE_SECRET_KEY && !!config.STRIPE_WEBHOOK_SECRET,
      webSearch: !!config.BRAVE_SEARCH_API_KEY,
      llm: !!config.LLM_API_KEY && !!config.LLM_MODEL,
      currency: config.STORE_CURRENCY,
      researchDailyLimit: config.MARKET_DAILY_RUN_LIMIT,
      llmDailyLimit: config.LLM_DAILY_CALL_LIMIT,
    }),
)
