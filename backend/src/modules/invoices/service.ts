import type { Order, Refund } from '@prisma/client'
import type { Tx } from '../../lib/db.js'
import { nextNumber } from '../../lib/common.js'
export async function issueInvoice(tx: Tx, order: Order) {
  const existing = await tx.invoice.findUnique({ where: { orderId: order.id } })
  if (existing) return existing
  return tx.invoice.create({
    data: {
      number: await nextNumber(tx, 'BMINV'),
      orderId: order.id,
      currency: order.currency,
      subtotalMinor: order.subtotalMinor,
      taxMinor: order.taxMinor,
      shippingMinor: order.shippingMinor,
      totalMinor: order.totalMinor,
    },
  })
}
export async function issueCreditNote(tx: Tx, refund: Refund, orderId: string) {
  const existing = await tx.creditNote.findUnique({ where: { refundId: refund.id } })
  if (existing) return existing
  const invoice = await tx.invoice.findUnique({ where: { orderId } })
  if (!invoice) return null
  return tx.creditNote.create({
    data: {
      number: await nextNumber(tx, 'BMCN'),
      invoiceId: invoice.id,
      refundId: refund.id,
      amountMinor: refund.amountMinor,
    },
  })
}
