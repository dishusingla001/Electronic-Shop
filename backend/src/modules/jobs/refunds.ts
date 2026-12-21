import type { Refund, Payment } from '@prisma/client'
import { db, transaction } from '../../lib/db.js'
import { AppError } from '../../lib/errors.js'
import { stripeClient } from '../payments/provider.js'
import { completeRefund } from '../payments/service.js'
export interface RefundResult {
  id: string
  amountMinor: bigint
  currency: string
  paymentReference: string
  status: string
}
export interface RefundProvider {
  refund(record: Refund & { payment: Payment }): Promise<RefundResult>
}
export function stripeRefundProvider(): RefundProvider {
  return {
    async refund(record) {
      const client = stripeClient()
      if (!record.payment.providerReference)
        throw new AppError(
          409,
          'PROVIDER_REFERENCE_MISSING',
          'The captured payment has no provider reference.',
        )
      if (!record.providerReference && Date.now() - record.createdAt.getTime() > 20 * 3600000)
        throw new AppError(
          409,
          'REFUND_RECONCILIATION_REQUIRED',
          'The refund is outside the safe retry window and requires provider reconciliation.',
        )
      const result = record.providerReference
        ? await client.refunds.retrieve(record.providerReference)
        : await client.refunds.create(
            {
              payment_intent: record.payment.providerReference,
              amount: Number(record.amountMinor),
              metadata: { brandmartRefundId: record.id },
            },
            { idempotencyKey: record.id },
          )
      return {
        id: result.id,
        amountMinor: BigInt(result.amount),
        currency: result.currency.toUpperCase(),
        paymentReference:
          typeof result.payment_intent === 'string'
            ? result.payment_intent
            : result.payment_intent?.id || '',
        status: result.status || 'pending',
      }
    },
  }
}
export async function processRefund(
  refundId: string,
  provider: RefundProvider = stripeRefundProvider(),
) {
  const refund = await db.refund.findUniqueOrThrow({
    where: { id: refundId },
    include: { payment: true },
  })
  if (refund.status !== 'PENDING') return refund
  if (refund.payment.provider !== 'STRIPE')
    throw new AppError(409, 'WRONG_REFUND_PROVIDER', 'This worker only processes Stripe refunds.')
  const result = await provider.refund(refund)
  if (
    result.amountMinor !== refund.amountMinor ||
    result.currency !== refund.payment.currency ||
    result.paymentReference !== refund.payment.providerReference ||
    (refund.providerReference && refund.providerReference !== result.id)
  )
    throw new AppError(
      409,
      'REFUND_MISMATCH',
      'The provider refund does not match the allocated refund.',
    )
  return transaction(async (tx) => {
    const current = await tx.refund.findUniqueOrThrow({ where: { id: refund.id } })
    if (current.status !== 'PENDING') return current
    if (result.status === 'succeeded')
      return completeRefund(tx, refund.id, result.id, `refund-worker:${refund.id}`)
    if (['failed', 'canceled'].includes(result.status))
      return tx.refund.update({
        where: { id: refund.id },
        data: { status: 'FAILED', providerReference: result.id },
      })
    return tx.refund.update({ where: { id: refund.id }, data: { providerReference: result.id } })
  })
}
