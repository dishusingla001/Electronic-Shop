import { Router } from 'express'
import { z } from 'zod'
import { config } from '../../config.js'
import { db, transaction } from '../../lib/db.js'
import { actor, audit, has, pageQuery, paged, pagination, send, text } from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
export const storefrontRouter = Router()
endpoint(
  storefrontRouter,
  {
    method: 'get',
    path: '/store/config',
    tag: 'Storefront',
    summary: 'Read public currency, shipping and reservation policy',
  },
  async (_req, res) =>
    send(res, {
      currency: config.STORE_CURRENCY,
      shippingMinor: config.SHIPPING_MINOR,
      reservationMinutes: config.RESERVATION_MINUTES,
    }),
)
endpoint(
  storefrontRouter,
  {
    method: 'post',
    path: '/support/requests',
    tag: 'Support',
    summary: 'Store an authenticated support request',
    auth: true,
    status: 201,
    body: z.object({ topic: text(100), message: text(3000) }).strict(),
  },
  async (req, res) => {
    const request = await transaction(async (tx) => {
      const result = await tx.supportRequest.create({
        data: { userId: actor(req).id, ...req.body },
      })
      await audit(tx, req, 'support.request_created', 'SupportRequest', result.id)
      return result
    })
    send(res, request, 201)
  },
)
endpoint(
  storefrontRouter,
  {
    method: 'get',
    path: '/support/requests',
    tag: 'Support',
    summary: 'Read your requests; authorized support staff may read all requests',
    auth: true,
    query: pageQuery,
  },
  async (req, res) => {
    const q = pageQuery.parse(req.query)
    const where = {
      ...(has(req, 'customers:read') ? {} : { userId: actor(req).id }),
      ...(q.q ? { topic: { contains: q.q, mode: 'insensitive' as const } } : {}),
    }
    const [items, total] = await db.$transaction([
      db.supportRequest.findMany({
        where,
        ...pagination(q),
        select: {
          id: true,
          topic: true,
          message: true,
          createdAt: true,
          user: { select: { name: true, email: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.supportRequest.count({ where }),
    ])
    paged(res, items, total, q)
  },
)
