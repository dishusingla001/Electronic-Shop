import { Router } from 'express'
import { PaymentProvider, Prisma } from '@prisma/client'
import { z } from 'zod'
import { db, transaction } from '../../lib/db.js'
import {
  actor,
  amount,
  audit,
  has,
  idempotent,
  idParam,
  key,
  pageQuery,
  paged,
  pagination,
  send,
  text,
  uuid,
} from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
import { AppError } from '../../lib/errors.js'
import { stripeClient, stripeEnabled } from './provider.js'
import { completeRefund, settleManual } from './service.js'
import { redactOrder } from '../orders/service.js'
export const paymentsRouter = Router()
const paymentInput = z.object({ orderId: uuid, provider: z.nativeEnum(PaymentProvider) }).strict()
endpoint(
  paymentsRouter,
  {
    method: 'post',
    path: '/payments/intents',
    tag: 'Payments',
    summary: 'Create a pending payment from server totals; Idempotency-Key required',
    auth: true,
    body: paymentInput,
    status: 201,
  },
  async (req, res) => {
    const commandKey = key(req)
    if (req.body.provider === 'STRIPE' && !stripeEnabled())
      throw new AppError(
        503,
        'STRIPE_NOT_CONFIGURED',
        'Stripe and its webhook must be configured before accepting Stripe payments.',
      )
    const result = await transaction(async (tx) => {
      const command = await idempotent(
        tx,
        `payment.intent:${actor(req).id}`,
        commandKey,
        req.body,
        async () => {
          const order = await tx.order.findFirst({
            where: {
              id: req.body.orderId,
              ...(has(req, 'payments:manage') ? {} : { customer: { userId: actor(req).id } }),
            },
          })
          if (!order) throw new AppError(404, 'NOT_FOUND', 'The order was not found.')
          if (order.status !== 'AWAITING_PAYMENT' || order.expiresAt <= new Date())
            throw new AppError(
              409,
              'ORDER_NOT_PAYABLE',
              'The order is not awaiting payment or its reservation expired.',
            )
          const pending = await tx.payment.findFirst({
            where: { orderId: order.id, status: 'PENDING' },
          })
          if (pending) {
            if (pending.provider !== req.body.provider)
              throw new AppError(
                409,
                'PAYMENT_IN_PROGRESS',
                'A payment using another provider is already in progress.',
              )
            return pending.id
          }
          const payment = await tx.payment.create({
            data: {
              orderId: order.id,
              provider: req.body.provider,
              status: 'PENDING',
              amountMinor: order.totalMinor,
              currency: order.currency,
            },
          })
          await audit(tx, req, 'payment.intent_created', 'Payment', payment.id, {
            provider: payment.provider,
          })
          return payment.id
        },
      )
      return {
        ...command,
        payment: await tx.payment.findUniqueOrThrow({
          where: { id: command.resourceId },
          include: {
            order: {
              select: { status: true, expiresAt: true, customer: { select: { userId: true } } },
            },
          },
        }),
      }
    })
    if (!has(req, 'payments:manage') && result.payment.order.customer.userId !== actor(req).id)
      throw new AppError(404, 'NOT_FOUND', 'The payment was not found.')
    let clientSecret: string | null = null
    if (result.payment.provider === 'STRIPE' && result.payment.status === 'PENDING') {
      if (
        result.payment.order.status !== 'AWAITING_PAYMENT' ||
        result.payment.order.expiresAt <= new Date()
      )
        throw new AppError(409, 'ORDER_NOT_PAYABLE', 'The order reservation is no longer active.')
      try {
        const gateway = stripeClient()
        const intent = result.payment.providerReference
          ? await gateway.paymentIntents.retrieve(result.payment.providerReference)
          : await gateway.paymentIntents.create(
              {
                amount: Number(result.payment.amountMinor),
                currency: result.payment.currency.toLowerCase(),
                automatic_payment_methods: { enabled: true },
                metadata: {
                  brandmartPaymentId: result.payment.id,
                  brandmartOrderId: result.payment.orderId,
                },
              },
              { idempotencyKey: result.payment.id },
            )
        if (
          BigInt(intent.amount) !== result.payment.amountMinor ||
          intent.currency.toUpperCase() !== result.payment.currency
        )
          throw new AppError(
            409,
            'PAYMENT_MISMATCH',
            'The gateway amount does not match the order.',
          )
        await db.payment.update({
          where: { id: result.payment.id },
          data: { providerReference: intent.id },
        })
        result.payment.providerReference = intent.id
        clientSecret = intent.client_secret
      } catch (error) {
        if (error instanceof AppError) throw error
        throw new AppError(
          503,
          'PAYMENT_PROVIDER_UNAVAILABLE',
          'The gateway could not respond. Retry using the same idempotency key.',
        )
      }
    }
    const { order: _order, ...payment } = result.payment
    res.set('Cache-Control', 'no-store')
    send(res, { ...result, payment, clientSecret }, result.replayed ? 200 : 201)
  },
)
endpoint(
  paymentsRouter,
  {
    method: 'get',
    path: '/payments/:id',
    tag: 'Payments',
    summary: 'Read your payment status or a payment permitted by your staff role',
    auth: true,
  },
  async (req, res) => {
    const payment = await db.payment.findFirst({
      where: {
        id: idParam(req),
        ...(has(req, 'payments:manage') ? {} : { order: { customer: { userId: actor(req).id } } }),
      },
      include: { refunds: true },
    })
    if (!payment) throw new AppError(404, 'NOT_FOUND', 'The payment was not found.')
    send(res, payment)
  },
)
endpoint(
  paymentsRouter,
  {
    method: 'post',
    path: '/payments/:id/confirm',
    tag: 'Payments',
    summary: 'Authorized staff record a received manual payment; customers cannot capture',
    permission: 'payments:manage',
    body: z.object({ reference: text(100) }).strict(),
  },
  async (req, res) => {
    const payment = await db.payment.findUniqueOrThrow({ where: { id: idParam(req) } })
    if (payment.provider !== 'MANUAL')
      throw new AppError(
        409,
        'PROVIDER_CONFIRMATION_REQUIRED',
        'Stripe captures must be verified by its webhook.',
      )
    send(
      res,
      await settleManual(payment.id, {
        provider: 'MANUAL',
        providerReference: `manual:${req.body.reference}`,
        amountMinor: payment.amountMinor,
        currency: payment.currency,
        actorId: actor(req).id,
        requestId: req.requestId,
      }),
    )
  },
)
endpoint(
  paymentsRouter,
  {
    method: 'post',
    path: '/payments/:id/refunds',
    tag: 'Payments',
    summary: 'Allocate a manual or queued Stripe refund; Idempotency-Key required',
    permission: 'payments:manage',
    body: z
      .object({
        amountMinor: amount.refine((v) => v > 0, 'Refunds must be positive.'),
        reason: text(300),
      })
      .strict(),
    status: 201,
  },
  async (req, res) => {
    const paymentId = idParam(req)
    const commandKey = key(req)
    const result = await transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Payment" WHERE id=${paymentId}::uuid FOR UPDATE`
      const command = await idempotent(
        tx,
        `payment.refund:${paymentId}`,
        commandKey,
        req.body,
        async () => {
          const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } })
          if (!['CAPTURED', 'PARTIALLY_REFUNDED'].includes(payment.status))
            throw new AppError(
              409,
              'PAYMENT_NOT_REFUNDABLE',
              'Only captured funds can be refunded.',
            )
          const allocated = await tx.refund.aggregate({
            where: { paymentId, status: { in: ['PENDING', 'SUCCEEDED'] } },
            _sum: { amountMinor: true },
          })
          const value = BigInt(req.body.amountMinor)
          if (value + (allocated._sum.amountMinor || 0n) > payment.amountMinor)
            throw new AppError(
              409,
              'REFUND_EXCEEDS_PAYMENT',
              'The amount exceeds the unallocated captured balance.',
            )
          const refund = await tx.refund.create({
            data: { paymentId, amountMinor: value, reason: req.body.reason },
          })
          if (payment.provider === 'MANUAL')
            await completeRefund(tx, refund.id, `manual-refund:${refund.id}`, req.requestId)
          else
            await tx.job.create({
              data: {
                kind: 'STRIPE_REFUND',
                resourceId: refund.id,
                payload: { refundId: refund.id },
              },
            })
          await audit(tx, req, 'refund.requested', 'Refund', refund.id, {
            amountMinor: value.toString(),
          })
          return refund.id
        },
      )
      return {
        ...command,
        refund: await tx.refund.findUnique({ where: { id: command.resourceId } }),
      }
    })
    send(res, result, result.replayed ? 200 : 201)
  },
)
const invoiceQuery = pageQuery.extend({ orderId: uuid.optional() }).strict()
endpoint(
  paymentsRouter,
  {
    method: 'get',
    path: '/invoices',
    tag: 'Invoices',
    summary: 'List your invoices or authorized staff invoice records',
    auth: true,
    query: invoiceQuery,
  },
  async (req, res) => {
    const q = invoiceQuery.parse(req.query)
    const where: Prisma.InvoiceWhereInput = {
      ...(has(req, 'invoices:read') ? {} : { order: { customer: { userId: actor(req).id } } }),
      ...(q.orderId ? { orderId: q.orderId } : {}),
    }
    const [data, total] = await db.$transaction([
      db.invoice.findMany({
        where,
        ...pagination(q),
        include: { creditNotes: true },
        orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }],
      }),
      db.invoice.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  paymentsRouter,
  {
    method: 'get',
    path: '/invoices/:id',
    tag: 'Invoices',
    summary: 'Read an immutable operational invoice and order snapshots',
    auth: true,
  },
  async (req, res) => {
    const invoice = await db.invoice.findFirst({
      where: {
        id: idParam(req),
        ...(has(req, 'invoices:read') ? {} : { order: { customer: { userId: actor(req).id } } }),
      },
      include: { creditNotes: true, order: { include: { items: true, address: true } } },
    })
    if (!invoice) throw new AppError(404, 'NOT_FOUND', 'The invoice was not found.')
    send(res, { ...invoice, order: redactOrder(invoice.order) })
  },
)
