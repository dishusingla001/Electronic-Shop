import type { PaymentProvider } from '@prisma/client'
import type { Tx } from '../../lib/db.js'
import { transaction } from '../../lib/db.js'
import { AppError } from '../../lib/errors.js'
import { changeStock } from '../inventory/service.js'
import { releaseReservation } from '../orders/service.js'
import { issueInvoice, issueCreditNote } from '../invoices/service.js'
export interface CaptureEvidence {
  provider: PaymentProvider
  providerReference: string
  amountMinor: bigint
  currency: string
  actorId?: string
  requestId: string
}
export async function capturePayment(tx: Tx, paymentId: string, evidence: CaptureEvidence) {
  const payment = await tx.payment.findUniqueOrThrow({
    where: { id: paymentId },
    include: { order: { include: { items: true } } },
  })
  if (
    payment.provider !== evidence.provider ||
    payment.amountMinor !== evidence.amountMinor ||
    payment.currency !== evidence.currency ||
    (payment.providerReference && payment.providerReference !== evidence.providerReference)
  )
    throw new AppError(
      409,
      'PAYMENT_MISMATCH',
      'The provider evidence does not match this payment.',
    )
  if (['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(payment.status))
    return {
      state: 'CAPTURED' as const,
      payment: await tx.payment.findUniqueOrThrow({ where: { id: payment.id } }),
    }
  const order = payment.order
  const now = new Date()
  if (order.status !== 'AWAITING_PAYMENT' || order.expiresAt <= now) {
    if (order.status === 'AWAITING_PAYMENT')
      await releaseReservation(tx, order, 'EXPIRED', evidence.actorId, evidence.requestId)
    if (evidence.provider === 'MANUAL') return { state: 'EXPIRED' as const, payment }
    const updated = await tx.payment.update({
      where: { id: payment.id },
      data: { status: 'CAPTURED', providerReference: evidence.providerReference, capturedAt: now },
    })
    await tx.order.update({ where: { id: order.id }, data: { status: 'PAYMENT_REVIEW' } })
    const open = await tx.alert.findFirst({
      where: {
        type: 'PAYMENT_REVIEW',
        entityKey: order.id,
        status: { in: ['OPEN', 'ACKNOWLEDGED'] },
        ruleId: null,
      },
    })
    if (!open)
      await tx.alert.create({
        data: {
          type: 'PAYMENT_REVIEW',
          entityKey: order.id,
          title: 'Payment requires reconciliation',
          message:
            'A provider capture arrived after the order reservation ended or another payment settled. No additional stock was consumed. Review the provider payment and refund if appropriate.',
        },
      })
    await tx.auditLog.create({
      data: {
        actorId: evidence.actorId,
        action: 'payment.review_required',
        entityType: 'Payment',
        entityId: payment.id,
        requestId: evidence.requestId,
      },
    })
    return { state: 'REVIEW' as const, payment: updated }
  }
  for (const item of [...order.items].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
    if (!item.reserved)
      throw new AppError(409, 'RESERVATION_MISSING', 'The order reservation is no longer complete.')
    await changeStock(tx, {
      variantId: item.variantId,
      locationId: order.locationId,
      actorId: evidence.actorId,
      kind: 'SALE',
      deltaOnHand: -item.quantity,
      deltaReserved: -item.quantity,
      reason: 'Payment captured; reserved stock sold',
      referenceType: 'ORDER',
      referenceId: order.id,
    })
  }
  await tx.orderItem.updateMany({
    where: { orderId: order.id, reserved: true },
    data: { reserved: false },
  })
  await tx.order.update({ where: { id: order.id }, data: { status: 'PAID', paidAt: now } })
  const updated = await tx.payment.update({
    where: { id: payment.id },
    data: { status: 'CAPTURED', providerReference: evidence.providerReference, capturedAt: now },
  })
  await issueInvoice(tx, order)
  await tx.auditLog.create({
    data: {
      actorId: evidence.actorId,
      action: 'payment.captured',
      entityType: 'Payment',
      entityId: payment.id,
      requestId: evidence.requestId,
      metadata: {
        orderId: order.id,
        amountMinor: payment.amountMinor.toString(),
        provider: evidence.provider,
      },
    },
  })
  return { state: 'CAPTURED' as const, payment: updated }
}
export async function completeRefund(
  tx: Tx,
  refundId: string,
  providerReference: string,
  requestId: string,
) {
  const refund = await tx.refund.findUniqueOrThrow({
    where: { id: refundId },
    include: { payment: true },
  })
  if (refund.status === 'SUCCEEDED') return refund
  if (refund.status === 'FAILED')
    throw new AppError(409, 'REFUND_ALREADY_FAILED', 'This refund was already marked failed.')
  if (refund.providerReference && refund.providerReference !== providerReference)
    throw new AppError(409, 'REFUND_MISMATCH', 'The refund reference does not match.')
  const updated = await tx.refund.update({
    where: { id: refund.id },
    data: { status: 'SUCCEEDED', providerReference, completedAt: new Date() },
  })
  const sum = await tx.refund.aggregate({
    where: { paymentId: refund.paymentId, status: 'SUCCEEDED' },
    _sum: { amountMinor: true },
  })
  await tx.payment.update({
    where: { id: refund.paymentId },
    data: {
      status:
        (sum._sum.amountMinor || 0n) >= refund.payment.amountMinor
          ? 'REFUNDED'
          : 'PARTIALLY_REFUNDED',
    },
  })
  await issueCreditNote(tx, updated, refund.payment.orderId)
  await tx.auditLog.create({
    data: {
      action: 'refund.completed',
      entityType: 'Refund',
      entityId: refund.id,
      requestId,
      metadata: { amountMinor: refund.amountMinor.toString() },
    },
  })
  return updated
}
export async function settleManual(paymentId: string, evidence: CaptureEvidence) {
  const result = await transaction((tx) => capturePayment(tx, paymentId, evidence))
  if (result.state === 'EXPIRED')
    throw new AppError(
      409,
      'ORDER_EXPIRED',
      'The unpaid order expired; no manual payment was recorded.',
    )
  return result
}
