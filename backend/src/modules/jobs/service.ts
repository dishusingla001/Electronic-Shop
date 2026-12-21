import { randomUUID } from 'node:crypto'
import type { Job } from '@prisma/client'
import { db, transaction } from '../../lib/db.js'
import { AppError } from '../../lib/errors.js'
import { processResearch } from '../market/service.js'
import type { SearchProvider } from '../market/provider.js'
import { processRefund, type RefundProvider } from './refunds.js'
export async function claimJob(workerId: string) {
  return transaction(async (tx) => {
    const jobs = await tx.$queryRaw<
      Job[]
    >`SELECT * FROM "Job" WHERE (status='PENDING' AND "nextRunAt"<=now()) OR (status='RUNNING' AND "leaseUntil"<now()) ORDER BY "nextRunAt","createdAt",id FOR UPDATE SKIP LOCKED LIMIT 1`
    if (!jobs[0]) return null
    return tx.job.update({
      where: { id: jobs[0].id },
      data: {
        status: 'RUNNING',
        lockedBy: workerId,
        leaseUntil: new Date(Date.now() + 60000),
        attempts: { increment: 1 },
      },
    })
  })
}
export interface JobProviders {
  search?: SearchProvider
  refund?: RefundProvider
}
export async function runJob(job: Job, workerId: string, providers: JobProviders = {}) {
  const current = await db.job.findFirst({
    where: { id: job.id, status: 'RUNNING', lockedBy: workerId, leaseUntil: { gt: new Date() } },
  })
  if (!current) return { leaseLost: true }
  try {
    if (current.attempts > 3)
      throw new AppError(
        409,
        'ATTEMPTS_EXHAUSTED',
        'The worker lease expired after the retry budget was exhausted.',
      )
    if (current.kind === 'MARKET_RESEARCH')
      await processResearch(current.resourceId, providers.search)
    else if (current.kind === 'STRIPE_REFUND')
      await processRefund(current.resourceId, providers.refund)
    else throw new AppError(422, 'UNKNOWN_JOB_KIND', 'This job kind is not supported.')
    const result = await db.job.updateMany({
      where: {
        id: current.id,
        status: 'RUNNING',
        lockedBy: workerId,
        leaseUntil: { gt: new Date() },
      },
      data: { status: 'COMPLETED', leaseUntil: null, lockedBy: null, lastError: null },
    })
    return { completed: result.count === 1, leaseLost: result.count === 0 }
  } catch (error) {
    const code = error instanceof AppError ? error.code : 'PROVIDER_OR_WORKER_ERROR'
    const permanent =
      current.attempts >= 3 ||
      (error instanceof AppError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 429)
    return transaction(async (tx) => {
      const owned = await tx.job.findFirst({
        where: { id: current.id, status: 'RUNNING', lockedBy: workerId },
      })
      if (!owned) return { leaseLost: true }
      await tx.job.update({
        where: { id: current.id },
        data: {
          status: permanent ? 'FAILED' : 'PENDING',
          lockedBy: null,
          leaseUntil: null,
          lastError: code,
          nextRunAt: new Date(Date.now() + Math.min(60000, 1000 * 2 ** current.attempts)),
        },
      })
      if (permanent) {
        let userId: string | undefined
        const type = current.kind === 'MARKET_RESEARCH' ? 'RESEARCH_FAILED' : 'PAYMENT_REVIEW'
        if (current.kind === 'MARKET_RESEARCH') {
          const run = await tx.researchRun.findUnique({ where: { id: current.resourceId } })
          if (run && run.status !== 'COMPLETED') {
            userId = run.userId
            await tx.researchRun.update({
              where: { id: run.id },
              data: { status: 'FAILED', errorCode: code },
            })
          }
        }
        const existing = await tx.alert.findFirst({
          where: {
            type,
            entityKey: `job:${current.id}`,
            status: { in: ['OPEN', 'ACKNOWLEDGED'] },
            ruleId: null,
          },
        })
        if (!existing)
          await tx.alert.create({
            data: {
              userId,
              type,
              entityKey: `job:${current.id}`,
              title:
                current.kind === 'MARKET_RESEARCH'
                  ? 'Research needs attention'
                  : 'Refund needs provider reconciliation',
              message: `Job ${current.id} stopped with code ${code}. No uncertain refund is assumed to have failed; reconcile the provider before releasing its allocation.`,
            },
          })
      }
      await tx.auditLog.create({
        data: {
          action: permanent ? 'job.failed' : 'job.retry_scheduled',
          entityType: 'Job',
          entityId: current.id,
          requestId: `worker:${randomUUID()}`,
          metadata: { kind: current.kind, attempt: current.attempts, errorCode: code },
        },
      })
      return { failed: permanent, retry: !permanent, errorCode: code }
    })
  }
}
export async function runNextJob(workerId: string, providers: JobProviders = {}) {
  const job = await claimJob(workerId)
  if (!job) return { claimed: false }
  return { claimed: true, jobId: job.id, ...(await runJob(job, workerId, providers)) }
}
