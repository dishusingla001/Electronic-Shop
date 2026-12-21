import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Request, Response } from 'express'
import type { Prisma } from '@prisma/client'
import type { Tx } from './db.js'
import { AppError } from './errors.js'
export const uuid = z.string().uuid()
export const text = (max = 100) => z.string().trim().min(1).max(max)
export const amount = z.number().int().min(0).max(1000000000000)
export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(150).optional(),
})
export function pagination(query: { page: number; limit: number }) {
  return { skip: (query.page - 1) * query.limit, take: query.limit }
}
export function paged(
  res: Response,
  data: unknown,
  total: number,
  query: { page: number; limit: number },
) {
  return res.json({
    data,
    meta: { page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit) },
  })
}
export function send(res: Response, data: unknown, status = 200) {
  return res.status(status).json({ data })
}
export function idParam(req: Request, name = 'id') {
  return uuid.parse(req.params[name])
}
export function actor(req: Request) {
  if (!req.actor) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication is required.')
  return req.actor
}
export function has(req: Request, permission: string) {
  return !!req.actor?.permissions.has(permission)
}
export function key(req: Request) {
  return z
    .string()
    .regex(/^[a-zA-Z0-9_-]{8,128}$/, 'An 8–128 character Idempotency-Key header is required.')
    .parse(req.get('Idempotency-Key'))
}
function canonical(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonical(v)]),
    )
  return value
}
export function fingerprint(value: unknown) {
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex')
}
export async function audit(
  tx: Tx,
  req: Request,
  action: string,
  entityType: string,
  entityId: string,
  metadata?: Prisma.InputJsonValue,
) {
  await tx.auditLog.create({
    data: {
      actorId: req.actor?.id,
      action,
      entityType,
      entityId,
      requestId: req.requestId,
      ...(metadata ? { metadata } : {}),
    },
  })
}
export async function idempotent(
  tx: Tx,
  scope: string,
  idempotencyKey: string,
  payload: unknown,
  action: () => Promise<string>,
) {
  const requestHash = fingerprint(payload)
  const existing = await tx.idempotencyRecord.findUnique({
    where: { scope_key: { scope, key: idempotencyKey } },
  })
  if (existing) {
    if (existing.requestHash !== requestHash)
      throw new AppError(
        409,
        'IDEMPOTENCY_CONFLICT',
        'This key was already used with a different request.',
      )
    return { resourceId: existing.resourceId, replayed: true }
  }
  const resourceId = await action()
  await tx.idempotencyRecord.create({
    data: { scope, key: idempotencyKey, requestHash, resourceId },
  })
  return { resourceId, replayed: false }
}
export async function nextNumber(tx: Tx, prefix: string) {
  const year = new Date().getUTCFullYear()
  const record = await tx.sequence.upsert({
    where: { key: `${prefix}-${year}` },
    create: { key: `${prefix}-${year}`, value: 1 },
    update: { value: { increment: 1 } },
  })
  return `${prefix}-${year}-${String(record.value).padStart(7, '0')}`
}
export function lineTotals(unitPriceMinor: bigint, quantity: number, taxRateBps: number) {
  const subtotalMinor = unitPriceMinor * BigInt(quantity)
  const taxMinor = (subtotalMinor * BigInt(taxRateBps) + 5000n) / 10000n
  return { subtotalMinor, taxMinor, totalMinor: subtotalMinor + taxMinor }
}
export function safeUrl(value: string) {
  const url = new URL(value)
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (
    [...url.searchParams.keys()].some((k) =>
      /^(api[_-]?key|key|token|access_token|secret|password|authorization)$/i.test(k),
    )
  )
    throw new AppError(422, 'CREDENTIALS_IN_URL', 'Do not store credentials in source URLs.')
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.includes(':') ||
    /^\d+(\.\d+){3}$/.test(host) ||
    !host.includes('.')
  )
    throw new AppError(
      422,
      'INVALID_SOURCE_URL',
      'Use a public HTTPS URL without credentials or a custom port.',
    )
  url.hash = ''
  return url.toString()
}
