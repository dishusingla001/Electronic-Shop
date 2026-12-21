import { Router } from 'express'
import { AlertStatus, Prisma } from '@prisma/client'
import { z } from 'zod'
import { db, transaction } from '../../lib/db.js'
import {
  actor,
  amount,
  audit,
  idParam,
  pageQuery,
  paged,
  pagination,
  send,
  text,
  uuid,
} from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
import { AppError } from '../../lib/errors.js'
import { evaluateAlerts } from './service.js'
export const alertsRouter = Router()
const input = z
  .object({
    name: text(120),
    type: z.enum(['LOW_STOCK', 'PRICE_BELOW']),
    variantId: uuid.optional(),
    threshold: amount,
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    region: text(60).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.type === 'LOW_STOCK' && (value.threshold > 1000000 || value.currency || value.region))
      ctx.addIssue({
        code: 'custom',
        message: 'Low-stock thresholds are unit counts up to 1,000,000; omit currency and region.',
      })
    if (
      value.type === 'PRICE_BELOW' &&
      (!value.variantId || !value.currency || !value.region || value.threshold <= 0)
    )
      ctx.addIssue({
        code: 'custom',
        message:
          'Price rules require a variant, currency, region and positive threshold in minor units.',
      })
  })
endpoint(
  alertsRouter,
  {
    method: 'get',
    path: '/alert-rules',
    tag: 'Alerts',
    summary: 'List your alert rules',
    permission: 'alerts:manage',
    query: pageQuery,
  },
  async (req, res) => {
    const q = pageQuery.parse(req.query)
    const where = { userId: actor(req).id }
    const [data, total] = await db.$transaction([
      db.alertRule.findMany({ where, ...pagination(q), orderBy: { id: 'asc' } }),
      db.alertRule.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  alertsRouter,
  {
    method: 'post',
    path: '/alert-rules',
    tag: 'Alerts',
    summary: 'Create a stock or source-price threshold rule',
    permission: 'alerts:manage',
    body: input,
    status: 201,
  },
  async (req, res) => {
    const value = req.body as z.infer<typeof input>
    send(
      res,
      await transaction(async (tx) => {
        if ((await tx.alertRule.count({ where: { userId: actor(req).id } })) >= 100)
          throw new AppError(409, 'RULE_LIMIT', 'You can create up to 100 alert rules.')
        if (value.variantId) {
          const variant = await tx.variant.findUniqueOrThrow({ where: { id: value.variantId } })
          if (value.type === 'PRICE_BELOW' && value.currency !== variant.currency)
            throw new AppError(
              422,
              'CURRENCY_MISMATCH',
              'The rule currency must match the variant currency.',
            )
        }
        const rule = await tx.alertRule.create({
          data: { ...value, threshold: BigInt(value.threshold), userId: actor(req).id },
        })
        await audit(tx, req, 'alert_rule.created', 'AlertRule', rule.id)
        return rule
      }),
      201,
    )
  },
)
endpoint(
  alertsRouter,
  {
    method: 'patch',
    path: '/alert-rules/:id',
    tag: 'Alerts',
    summary: 'Update your alert threshold or enable/disable the rule',
    permission: 'alerts:manage',
    body: z
      .object({
        name: text(120).optional(),
        threshold: amount.optional(),
        active: z.boolean().optional(),
      })
      .strict()
      .refine((v) => Object.keys(v).length > 0),
  },
  async (req, res) => {
    const id = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const rule = await tx.alertRule.findFirst({ where: { id, userId: actor(req).id } })
        if (!rule) throw new AppError(404, 'NOT_FOUND', 'The alert rule was not found.')
        if (
          req.body.threshold !== undefined &&
          ((rule.type === 'LOW_STOCK' && req.body.threshold > 1000000) ||
            (rule.type === 'PRICE_BELOW' && req.body.threshold <= 0))
        )
          throw new AppError(422, 'INVALID_THRESHOLD', 'The threshold is invalid for this rule.')
        const updated = await tx.alertRule.update({
          where: { id },
          data: {
            ...req.body,
            ...(req.body.threshold !== undefined ? { threshold: BigInt(req.body.threshold) } : {}),
          },
        })
        await audit(tx, req, 'alert_rule.updated', 'AlertRule', id)
        return updated
      }),
    )
  },
)
const alertQuery = pageQuery.extend({ status: z.nativeEnum(AlertStatus).optional() }).strict()
endpoint(
  alertsRouter,
  {
    method: 'get',
    path: '/alerts',
    tag: 'Alerts',
    summary: 'Read your alerts and operational system alerts',
    permission: 'alerts:manage',
    query: alertQuery,
  },
  async (req, res) => {
    const q = alertQuery.parse(req.query)
    const where: Prisma.AlertWhereInput = {
      OR: [{ userId: actor(req).id }, { userId: null }],
      ...(q.status ? { status: q.status } : {}),
    }
    const [data, total] = await db.$transaction([
      db.alert.findMany({
        where,
        ...pagination(q),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.alert.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  alertsRouter,
  {
    method: 'patch',
    path: '/alerts/:id',
    tag: 'Alerts',
    summary: 'Acknowledge or resolve an alert without duplicating active notifications',
    permission: 'alerts:manage',
    body: z.object({ status: z.enum(['ACKNOWLEDGED', 'RESOLVED']) }).strict(),
  },
  async (req, res) => {
    const id = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const alert = await tx.alert.findFirst({
          where: { id, OR: [{ userId: actor(req).id }, { userId: null }] },
        })
        if (!alert) throw new AppError(404, 'NOT_FOUND', 'The alert was not found.')
        if (alert.status === 'RESOLVED' && req.body.status !== 'RESOLVED')
          throw new AppError(
            409,
            'ALERT_ALREADY_RESOLVED',
            'A resolved alert cannot be acknowledged again.',
          )
        const updated = await tx.alert.update({ where: { id }, data: { status: req.body.status } })
        await audit(tx, req, 'alert.status_changed', 'Alert', id, { status: updated.status })
        return updated
      }),
    )
  },
)
endpoint(
  alertsRouter,
  {
    method: 'post',
    path: '/jobs/evaluate-alerts',
    tag: 'Operations',
    summary: 'Evaluate all currently authorized active alert rules',
    permission: 'jobs:manage',
  },
  async (_req, res) => send(res, await evaluateAlerts()),
)
