import { Router } from 'express'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { db, transaction } from '../../lib/db.js'
import {
  actor,
  audit,
  idParam,
  pageQuery,
  paged,
  pagination,
  send,
  text,
} from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
import { AppError } from '../../lib/errors.js'
export const reviewsRouter = Router()
const reviewInput = z
  .object({ rating: z.number().int().min(1).max(5), title: text(120), body: text(3000) })
  .strict()
const publicReview = {
  id: true,
  productId: true,
  rating: true,
  title: true,
  body: true,
  createdAt: true,
  updatedAt: true,
  user: { select: { id: true, name: true } },
} satisfies Prisma.ReviewSelect
endpoint(
  reviewsRouter,
  {
    method: 'get',
    path: '/products/:id/reviews',
    tag: 'Reviews',
    summary: 'List published reviews with public author fields',
    query: pageQuery,
  },
  async (req, res) => {
    const productId = idParam(req)
    const q = pageQuery.parse(req.query)
    const where: Prisma.ReviewWhereInput = {
      productId,
      status: 'PUBLISHED',
      product: { active: true, category: { active: true } },
    }
    const [data, total] = await db.$transaction([
      db.review.findMany({
        where,
        ...pagination(q),
        select: publicReview,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.review.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  reviewsRouter,
  {
    method: 'post',
    path: '/products/:id/reviews',
    tag: 'Reviews',
    summary: 'Review a delivered purchase; one review per customer/product',
    auth: true,
    body: reviewInput,
    status: 201,
  },
  async (req, res) => {
    const productId = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const purchased = await tx.orderItem.findFirst({
          where: {
            variant: { productId },
            order: {
              customer: { userId: actor(req).id },
              status: 'DELIVERED',
              payments: { some: { status: { in: ['CAPTURED', 'PARTIALLY_REFUNDED'] } } },
            },
          },
        })
        if (!purchased)
          throw new AppError(
            403,
            'VERIFIED_PURCHASE_REQUIRED',
            'A delivered, paid purchase is required before reviewing this product.',
          )
        const review = await tx.review.create({
          data: { ...req.body, productId, userId: actor(req).id },
          select: publicReview,
        })
        await audit(tx, req, 'review.created', 'Review', review.id)
        return review
      }),
      201,
    )
  },
)
endpoint(
  reviewsRouter,
  {
    method: 'patch',
    path: '/reviews/:id',
    tag: 'Reviews',
    summary: 'Edit only your own review; moderation state is protected',
    auth: true,
    body: reviewInput.partial().refine((v) => Object.keys(v).length > 0),
  },
  async (req, res) => {
    const id = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const review = await tx.review.findFirst({ where: { id, userId: actor(req).id } })
        if (!review) throw new AppError(404, 'NOT_FOUND', 'The review was not found.')
        const updated = await tx.review.update({
          where: { id },
          data: req.body,
          select: publicReview,
        })
        await audit(tx, req, 'review.edited', 'Review', id)
        return updated
      }),
    )
  },
)
endpoint(
  reviewsRouter,
  {
    method: 'patch',
    path: '/reviews/:id/moderation',
    tag: 'Reviews',
    summary: 'Hide or republish a review with an audit reason',
    permission: 'reviews:moderate',
    body: z.object({ status: z.enum(['PUBLISHED', 'HIDDEN']), reason: text(300) }).strict(),
  },
  async (req, res) => {
    const id = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const review = await tx.review.update({ where: { id }, data: { status: req.body.status } })
        await audit(tx, req, 'review.moderated', 'Review', id, {
          status: review.status,
          reason: req.body.reason,
        })
        return review
      }),
    )
  },
)
