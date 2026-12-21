import { Router } from 'express'
import { OrderStatus, Prisma } from '@prisma/client'
import { z } from 'zod'
import { config } from '../../config.js'
import { db, transaction } from '../../lib/db.js'
import {
  actor,
  audit,
  has,
  idempotent,
  idParam,
  key,
  lineTotals,
  nextNumber,
  pageQuery,
  paged,
  pagination,
  send,
  uuid,
} from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
import { AppError } from '../../lib/errors.js'
import { changeStock } from '../inventory/service.js'
import { expireOrders, redactOrder, releaseReservation } from './service.js'
export const ordersRouter = Router()
const orderQuery = pageQuery
  .extend({ status: z.nativeEnum(OrderStatus).optional(), customerId: uuid.optional() })
  .strict()
endpoint(
  ordersRouter,
  {
    method: 'post',
    path: '/orders',
    tag: 'Orders',
    summary: 'Checkout your cart with stock reservation; Idempotency-Key required',
    auth: true,
    body: z.object({ addressId: uuid }).strict(),
    status: 201,
  },
  async (req, res) => {
    const commandKey = key(req)
    const userId = actor(req).id
    const result = await transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId}::uuid FOR UPDATE`
      const command = await idempotent(tx, `checkout:${userId}`, commandKey, req.body, async () => {
        const address = await tx.address.findFirst({
          where: { id: req.body.addressId, customer: { userId } },
          include: { customer: true },
        })
        if (!address) throw new AppError(404, 'NOT_FOUND', 'The delivery address was not found.')
        const location = await tx.location.findFirst({ where: { isDefault: true, active: true } })
        if (!location)
          throw new AppError(
            503,
            'WAREHOUSE_NOT_CONFIGURED',
            'No active fulfilment location is configured.',
          )
        const cart = await tx.cart.findUnique({
          where: { userId },
          include: {
            items: {
              include: { variant: { include: { product: { include: { category: true } } } } },
            },
          },
        })
        if (!cart?.items.length)
          throw new AppError(409, 'EMPTY_CART', 'Add items to your cart before checkout.')
        if (
          cart.items.some(
            (i) =>
              !i.variant.active ||
              !i.variant.product.active ||
              !i.variant.product.category.active ||
              i.variant.currency !== config.STORE_CURRENCY,
          )
        )
          throw new AppError(
            409,
            'UNAVAILABLE_PRODUCT',
            'A cart item is no longer available in the store currency.',
          )
        const lines = cart.items.map((item) => ({
          variantId: item.variantId,
          productName: item.variant.product.name,
          variantName: item.variant.name,
          sku: item.variant.sku,
          quantity: item.quantity,
          unitPriceMinor: item.variant.priceMinor,
          unitCostMinor: item.variant.costMinor,
          taxRateBps: item.variant.taxRateBps,
          ...lineTotals(item.variant.priceMinor, item.quantity, item.variant.taxRateBps),
        }))
        const subtotalMinor = lines.reduce((s, i) => s + i.subtotalMinor, 0n),
          taxMinor = lines.reduce((s, i) => s + i.taxMinor, 0n),
          shippingMinor = BigInt(config.SHIPPING_MINOR)
        if (subtotalMinor + taxMinor + shippingMinor <= 0n)
          throw new AppError(
            409,
            'ZERO_TOTAL_UNSUPPORTED',
            'A checkout order must have a positive total.',
          )
        const order = await tx.order.create({
          data: {
            number: await nextNumber(tx, 'BM'),
            customerId: address.customerId,
            customerName: address.customer.name,
            createdById: userId,
            locationId: location.id,
            currency: config.STORE_CURRENCY,
            subtotalMinor,
            taxMinor,
            shippingMinor,
            totalMinor: subtotalMinor + taxMinor + shippingMinor,
            expiresAt: new Date(Date.now() + config.RESERVATION_MINUTES * 60000),
            items: { create: lines },
            address: {
              create: {
                name: address.name,
                line1: address.line1,
                line2: address.line2,
                city: address.city,
                region: address.region,
                postalCode: address.postalCode,
                country: address.country,
                phone: address.phone,
              },
            },
          },
        })
        for (const line of [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId)))
          await changeStock(tx, {
            variantId: line.variantId,
            locationId: location.id,
            actorId: userId,
            kind: 'RESERVATION',
            deltaOnHand: 0,
            deltaReserved: line.quantity,
            reason: 'Checkout stock reservation',
            referenceType: 'ORDER',
            referenceId: order.id,
          })
        await tx.cartItem.deleteMany({ where: { cartId: cart.id } })
        await audit(tx, req, 'order.created', 'Order', order.id, { number: order.number })
        return order.id
      })
      return {
        ...command,
        order: await tx.order.findUniqueOrThrow({
          where: { id: command.resourceId },
          include: { items: true, address: true },
        }),
      }
    })
    send(res, { ...result, order: redactOrder(result.order) }, result.replayed ? 200 : 201)
  },
)
endpoint(
  ordersRouter,
  {
    method: 'get',
    path: '/orders',
    tag: 'Orders',
    summary: 'List your own orders; authorized staff may filter all orders',
    auth: true,
    query: orderQuery,
  },
  async (req, res) => {
    const q = orderQuery.parse(req.query)
    const staff = has(req, 'orders:read')
    if (q.customerId && !staff)
      throw new AppError(403, 'FORBIDDEN', 'Customer filtering requires staff access.')
    const where: Prisma.OrderWhereInput = {
      ...(staff ? {} : { customer: { userId: actor(req).id } }),
      ...(q.customerId ? { customerId: q.customerId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.q ? { number: { contains: q.q, mode: 'insensitive' } } : {}),
    }
    const [data, total] = await db.$transaction([
      db.order.findMany({
        where,
        ...pagination(q),
        include: { items: true, customer: { select: { id: true, name: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.order.count({ where }),
    ])
    paged(res, data.map(redactOrder), total, q)
  },
)
endpoint(
  ordersRouter,
  {
    method: 'get',
    path: '/orders/:id',
    tag: 'Orders',
    summary: 'Read your order or an order permitted by your staff role',
    auth: true,
  },
  async (req, res) => {
    const order = await db.order.findFirst({
      where: {
        id: idParam(req),
        ...(has(req, 'orders:read') ? {} : { customer: { userId: actor(req).id } }),
      },
      include: {
        items: true,
        address: true,
        payments: {
          select: {
            id: true,
            provider: true,
            status: true,
            amountMinor: true,
            currency: true,
            capturedAt: true,
          },
        },
        invoice: { select: { id: true, number: true, issuedAt: true } },
      },
    })
    if (!order) throw new AppError(404, 'NOT_FOUND', 'The order was not found.')
    send(res, redactOrder(order))
  },
)
endpoint(
  ordersRouter,
  {
    method: 'post',
    path: '/orders/:id/cancel',
    tag: 'Orders',
    summary: 'Cancel an unpaid order and release its reserved stock',
    auth: true,
  },
  async (req, res) => {
    const id = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const order = await tx.order.findFirst({
          where: {
            id,
            ...(has(req, 'orders:manage') ? {} : { customer: { userId: actor(req).id } }),
          },
          include: { items: true },
        })
        if (!order) throw new AppError(404, 'NOT_FOUND', 'The order was not found.')
        if (order.status === 'CANCELLED') return redactOrder(order)
        if (order.status !== 'AWAITING_PAYMENT')
          throw new AppError(
            409,
            'ORDER_NOT_CANCELLABLE',
            'Only an unpaid order can be cancelled directly.',
          )
        await releaseReservation(tx, order, 'CANCELLED', actor(req).id, req.requestId)
        return redactOrder(
          await tx.order.findUniqueOrThrow({ where: { id }, include: { items: true } }),
        )
      }),
    )
  },
)
endpoint(
  ordersRouter,
  {
    method: 'patch',
    path: '/orders/:id/status',
    tag: 'Orders',
    summary: 'Advance a paid order through fulfilment',
    permission: 'orders:manage',
    body: z.object({ status: z.enum(['PROCESSING', 'SHIPPED', 'DELIVERED']) }).strict(),
  },
  async (req, res) => {
    const id = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const order = await tx.order.findUniqueOrThrow({ where: { id } })
        const next = req.body.status as OrderStatus
        if (order.status === next) return order
        const transitions: Partial<Record<OrderStatus, OrderStatus>> = {
          PAID: 'PROCESSING',
          PROCESSING: 'SHIPPED',
          SHIPPED: 'DELIVERED',
        }
        if (transitions[order.status] !== next)
          throw new AppError(
            409,
            'INVALID_ORDER_TRANSITION',
            'The order cannot make that fulfilment transition.',
          )
        const updated = await tx.order.update({ where: { id }, data: { status: next } })
        await audit(tx, req, 'order.status_changed', 'Order', id, { status: next })
        return updated
      }),
    )
  },
)
endpoint(
  ordersRouter,
  {
    method: 'post',
    path: '/jobs/expire-orders',
    tag: 'Operations',
    summary: 'Run a bounded reservation-expiry sweep',
    permission: 'jobs:manage',
  },
  async (_req, res) => send(res, await expireOrders()),
)
