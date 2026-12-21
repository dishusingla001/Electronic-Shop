import { Router } from 'express'
import { z } from 'zod'
import { transaction } from '../../lib/db.js'
import { fingerprint, send, uuid } from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
import { AppError } from '../../lib/errors.js'
import { capturePayment, completeRefund } from './service.js'
import { verifyStripeEvent } from './provider.js'
export const webhookRouter = Router()
const intentSchema = z.object({
  id: z.string().min(1).max(200),
  amount: z.number().int().positive(),
  currency: z.string().length(3),
  metadata: z.object({ brandmartPaymentId: uuid }),
})
endpoint(
  webhookRouter,
  {
    method: 'post',
    path: '/webhooks/stripe',
    tag: 'Payments',
    summary: 'Stripe signed webhook; raw JSON and Stripe-Signature are required',
  },
  async (req, res) => {
    if (!Buffer.isBuffer(req.body))
      throw new AppError(400, 'RAW_BODY_REQUIRED', 'This endpoint requires a raw JSON body.')
    const event = verifyStripeEvent(req.body, req.get('Stripe-Signature') || '')
    const eventId = z.string().min(1).max(200).parse(event.id)
    const hash = fingerprint({ id: event.id, type: event.type, data: event.data.object })
    const outcome = await transaction(async (tx) => {
      const duplicate = await tx.webhookEvent.findUnique({
        where: { provider_eventId: { provider: 'STRIPE', eventId } },
      })
      if (duplicate) {
        if (duplicate.payloadHash !== hash)
          throw new AppError(
            409,
            'WEBHOOK_EVENT_CONFLICT',
            'This event ID was already processed with different content.',
          )
        return { duplicate: true }
      }
      let result: unknown = null
      if (event.type === 'payment_intent.succeeded') {
        const intent = intentSchema
          .extend({ amount_received: z.number().int().positive(), status: z.literal('succeeded') })
          .parse(event.data.object)
        if (intent.amount_received !== intent.amount)
          throw new AppError(
            409,
            'PAYMENT_MISMATCH',
            'The actual captured amount does not match the intended amount.',
          )
        result = await capturePayment(tx, intent.metadata.brandmartPaymentId, {
          provider: 'STRIPE',
          providerReference: intent.id,
          amountMinor: BigInt(intent.amount_received),
          currency: intent.currency.toUpperCase(),
          requestId: req.requestId,
        })
      } else if (event.type === 'payment_intent.payment_failed') {
        const intent = intentSchema.parse(event.data.object)
        const payment = await tx.payment.findUniqueOrThrow({
          where: { id: intent.metadata.brandmartPaymentId },
        })
        if (
          payment.provider !== 'STRIPE' ||
          (payment.providerReference && payment.providerReference !== intent.id) ||
          payment.amountMinor !== BigInt(intent.amount) ||
          payment.currency !== intent.currency.toUpperCase()
        )
          throw new AppError(409, 'PAYMENT_MISMATCH', 'The failed payment evidence does not match.')
        if (payment.status === 'PENDING')
          await tx.payment.update({
            where: { id: payment.id },
            data: { status: 'FAILED', providerReference: intent.id },
          })
      } else if (
        event.type === 'refund.updated' ||
        event.type === 'refund.failed' ||
        event.type === 'refund.created'
      ) {
        const refund = z
          .object({
            id: z.string().min(1).max(200),
            amount: z.number().int().positive(),
            status: z.string(),
            currency: z.string().length(3),
            payment_intent: z.union([z.string(), z.object({ id: z.string() })]),
            metadata: z.object({ brandmartRefundId: uuid }),
          })
          .parse(event.data.object)
        const record = await tx.refund.findUniqueOrThrow({
          where: { id: refund.metadata.brandmartRefundId },
          include: { payment: true },
        })
        if (
          record.payment.provider !== 'STRIPE' ||
          record.payment.currency !== refund.currency.toUpperCase() ||
          record.payment.providerReference !==
            (typeof refund.payment_intent === 'string'
              ? refund.payment_intent
              : refund.payment_intent.id) ||
          record.amountMinor !== BigInt(refund.amount) ||
          (record.providerReference && record.providerReference !== refund.id)
        )
          throw new AppError(409, 'REFUND_MISMATCH', 'The refund evidence does not match.')
        if (refund.status === 'succeeded')
          await completeRefund(tx, record.id, refund.id, req.requestId)
        else if (['failed', 'canceled'].includes(refund.status) && record.status === 'PENDING')
          await tx.refund.update({
            where: { id: record.id },
            data: { status: 'FAILED', providerReference: refund.id },
          })
      }
      await tx.webhookEvent.create({ data: { provider: 'STRIPE', eventId, payloadHash: hash } })
      return { duplicate: false, result }
    })
    send(res, { received: true, ...outcome })
  },
)
