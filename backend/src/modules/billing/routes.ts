import { Router } from 'express'
import { z } from 'zod'
import { config } from '../../config.js'
import { transaction } from '../../lib/db.js'
import {
  actor,
  audit,
  idempotent,
  key,
  lineTotals,
  nextNumber,
  send,
  text,
  uuid,
} from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
import { AppError } from '../../lib/errors.js'
import { changeStock } from '../inventory/service.js'
import { capturePayment } from '../payments/service.js'
import { redactOrder } from '../orders/service.js'
export const billingRouter = Router()
const saleInput = z
  .object({
    customerId: uuid.optional(),
    customerName: text(100).optional(),
    reference: text(100),
    items: z
      .array(z.object({ variantId: uuid, quantity: z.number().int().min(1).max(99) }).strict())
      .min(1)
      .max(50)
      .refine(
        (items) => new Set(items.map((i) => i.variantId)).size === items.length,
        'Use one sale line per variant.',
      ),
  })
  .strict()
  .refine(
    (v) => !v.customerId || !v.customerName,
    'Choose an existing customer or a walk-in name, not both.',
  )
endpoint(
  billingRouter,
  {
    method: 'post',
    path: '/admin/sales',
    tag: 'Billing',
    summary:
      'Record a received manual sale with stock, payment and invoice; Idempotency-Key required',
    permission: 'payments:manage',
    body: saleInput,
    status: 201,
  },
  async (req, res) => {
    const input = req.body as z.infer<typeof saleInput>
    const commandKey = key(req)
    const result = await transaction(async (tx) => {
      const command = await idempotent(
        tx,
        `billing.sale:${actor(req).id}`,
        commandKey,
        input,
        async () => {
          const location = await tx.location.findFirst({ where: { active: true, isDefault: true } })
          if (!location)
            throw new AppError(
              503,
              'WAREHOUSE_NOT_CONFIGURED',
              'An active default stock location is required.',
            )
          const variants = await tx.variant.findMany({
            where: {
              id: { in: input.items.map((i) => i.variantId) },
              active: true,
              product: { active: true, category: { active: true } },
            },
            include: { product: { select: { name: true } } },
          })
          if (
            variants.length !== input.items.length ||
            variants.some((v) => v.currency !== config.STORE_CURRENCY)
          )
            throw new AppError(
              409,
              'UNAVAILABLE_PRODUCT',
              'All sale variants must be active and use the store currency.',
            )
          const customer = input.customerId
            ? await tx.customer.findUniqueOrThrow({ where: { id: input.customerId } })
            : await tx.customer.create({ data: { name: input.customerName || 'Walk-in customer' } })
          const lines = input.items.map((item) => {
            const v = variants.find((v) => v.id === item.variantId)!
            return {
              variantId: v.id,
              productName: v.product.name,
              variantName: v.name,
              sku: v.sku,
              quantity: item.quantity,
              unitPriceMinor: v.priceMinor,
              unitCostMinor: v.costMinor,
              taxRateBps: v.taxRateBps,
              ...lineTotals(v.priceMinor, item.quantity, v.taxRateBps),
            }
          })
          const subtotalMinor = lines.reduce((s, i) => s + i.subtotalMinor, 0n),
            taxMinor = lines.reduce((s, i) => s + i.taxMinor, 0n)
          if (subtotalMinor + taxMinor <= 0n)
            throw new AppError(422, 'ZERO_TOTAL_UNSUPPORTED', 'A sale must have a positive total.')
          const order = await tx.order.create({
            data: {
              customerId: customer.id,
              customerName: customer.name,
              createdById: actor(req).id,
              locationId: location.id,
              number: await nextNumber(tx, 'BM'),
              currency: config.STORE_CURRENCY,
              subtotalMinor,
              taxMinor,
              shippingMinor: 0n,
              totalMinor: subtotalMinor + taxMinor,
              expiresAt: new Date(Date.now() + 60000),
              items: { create: lines },
            },
          })
          for (const line of [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId)))
            await changeStock(tx, {
              variantId: line.variantId,
              locationId: location.id,
              actorId: actor(req).id,
              kind: 'RESERVATION',
              deltaOnHand: 0,
              deltaReserved: line.quantity,
              reason: 'Staff sale reservation',
              referenceType: 'ORDER',
              referenceId: order.id,
            })
          const payment = await tx.payment.create({
            data: {
              orderId: order.id,
              provider: 'MANUAL',
              amountMinor: order.totalMinor,
              currency: order.currency,
            },
          })
          const captured = await capturePayment(tx, payment.id, {
            provider: 'MANUAL',
            providerReference: `manual:${input.reference}`,
            amountMinor: payment.amountMinor,
            currency: payment.currency,
            actorId: actor(req).id,
            requestId: req.requestId,
          })
          if (captured.state !== 'CAPTURED')
            throw new AppError(409, 'SALE_NOT_SETTLED', 'The sale could not be settled.')
          await audit(tx, req, 'billing.sale_recorded', 'Order', order.id)
          return order.id
        },
      )
      const order = await tx.order.findUniqueOrThrow({
        where: { id: command.resourceId },
        include: { items: true, invoice: true, payments: true },
      })
      return { ...command, order: redactOrder(order) }
    })
    send(res, result, result.replayed ? 200 : 201)
  },
)
