import { Router } from 'express'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { db } from '../../lib/db.js'
import { send } from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
import { AppError } from '../../lib/errors.js'
import { config } from '../../config.js'
export const analyticsRouter = Router()
const periodQuery = z
  .object({
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
  })
  .strict()
export function dateRange(input: z.infer<typeof periodQuery>) {
  const to = input.to ? new Date(input.to) : new Date()
  const from = input.from ? new Date(input.from) : new Date(to.getTime() - 30 * 86400000)
  if (from >= to || to.getTime() - from.getTime() > 366 * 86400000)
    throw new AppError(
      422,
      'INVALID_DATE_RANGE',
      'Use an increasing date range of at most 366 days.',
    )
  return { from, to }
}
endpoint(
  analyticsRouter,
  {
    method: 'get',
    path: '/analytics/sales',
    tag: 'Analytics',
    summary:
      'Reconcile settled sales, refunds and cost snapshots within an exclusive UTC date range',
    permission: 'analytics:read',
    query: periodQuery,
  },
  async (req, res) => {
    const range = dateRange(periodQuery.parse(req.query))
    const data = await db.$transaction(
      async (tx) => {
        const totals = await tx.$queryRaw<
          {
            orderCount: number
            grossCollectionsMinor: bigint
            merchandiseRevenueMinor: bigint
            taxAssessedMinor: bigint
            shippingMinor: bigint
          }[]
        >`SELECT COUNT(*)::integer AS "orderCount", COALESCE(SUM("totalMinor"),0)::bigint AS "grossCollectionsMinor", COALESCE(SUM("subtotalMinor"),0)::bigint AS "merchandiseRevenueMinor", COALESCE(SUM("taxMinor"),0)::bigint AS "taxAssessedMinor", COALESCE(SUM("shippingMinor"),0)::bigint AS "shippingMinor" FROM "Order" WHERE status IN ('PAID','PROCESSING','SHIPPED','DELIVERED') AND "paidAt">=${range.from} AND "paidAt"<${range.to}`
        const costs = await tx.$queryRaw<
          { costOfGoodsMinor: bigint }[]
        >`SELECT COALESCE(SUM(i."unitCostMinor"*i.quantity),0)::bigint AS "costOfGoodsMinor" FROM "OrderItem" i JOIN "Order" o ON o.id=i."orderId" WHERE o.status IN ('PAID','PROCESSING','SHIPPED','DELIVERED') AND o."paidAt">=${range.from} AND o."paidAt"<${range.to}`
        const refunds = await tx.$queryRaw<
          { refundsMinor: bigint }[]
        >`SELECT COALESCE(SUM(r."amountMinor"),0)::bigint AS "refundsMinor" FROM "Refund" r JOIN "Payment" p ON p.id=r."paymentId" JOIN "Order" o ON o.id=p."orderId" WHERE r.status='SUCCEEDED' AND o.status IN ('PAID','PROCESSING','SHIPPED','DELIVERED') AND r."completedAt">=${range.from} AND r."completedAt"<${range.to}`
        const review = await tx.$queryRaw<
          { reviewCapturedMinor: bigint }[]
        >`SELECT COALESCE(SUM(p."amountMinor"),0)::bigint AS "reviewCapturedMinor" FROM "Payment" p JOIN "Order" o ON o.id=p."orderId" WHERE o.status='PAYMENT_REVIEW' AND p.status IN ('CAPTURED','PARTIALLY_REFUNDED','REFUNDED') AND p."capturedAt">=${range.from} AND p."capturedAt"<${range.to}`
        const series = await tx.$queryRaw<
          { day: Date; orderCount: number; grossCollectionsMinor: bigint }[]
        >`SELECT date_trunc('day',"paidAt") AS day,COUNT(*)::integer AS "orderCount",SUM("totalMinor")::bigint AS "grossCollectionsMinor" FROM "Order" WHERE status IN ('PAID','PROCESSING','SHIPPED','DELIVERED') AND "paidAt">=${range.from} AND "paidAt"<${range.to} GROUP BY day ORDER BY day`
        return {
          ...totals[0],
          ...costs[0],
          ...refunds[0],
          ...review[0],
          netCollectionsMinor: totals[0].grossCollectionsMinor - refunds[0].refundsMinor,
          merchandiseMarginBeforeRefundsMinor:
            totals[0].merchandiseRevenueMinor - costs[0].costOfGoodsMinor,
          averageOrderMinor: totals[0].orderCount
            ? totals[0].grossCollectionsMinor / BigInt(totals[0].orderCount)
            : 0n,
          series,
        }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    )
    send(res, {
      source: 'DATABASE',
      period: range,
      currency: config.STORE_CURRENCY,
      ...data,
      definitions: {
        grossCollections: 'Settled order totals, including tax and shipping, by paidAt.',
        refunds:
          'Successful refunds completed during this period for settled orders, including refunds of earlier orders.',
        netCollections: 'Gross collections less period refunds. May be negative.',
        margin: 'Merchandise revenue less cost snapshots before refunds; not accounting profit.',
        tax: 'Tax assessed before refunds. This is not a tax filing report.',
        reviewFunds:
          'Captured funds for orders requiring reconciliation; excluded from settled revenue.',
      },
    })
  },
)
endpoint(
  analyticsRouter,
  {
    method: 'get',
    path: '/analytics/products',
    tag: 'Analytics',
    summary: 'Rank sold variants using immutable order-line snapshots',
    permission: 'analytics:read',
    query: periodQuery,
  },
  async (req, res) => {
    const range = dateRange(periodQuery.parse(req.query))
    const data = await db.$queryRaw<
      {
        variantId: string
        sku: string
        name: string
        units: bigint
        merchandiseRevenueMinor: bigint
        costOfGoodsMinor: bigint
      }[]
    >`SELECT i."variantId",i.sku,MAX(i."productName") AS name,SUM(i.quantity)::bigint AS units,SUM(i."subtotalMinor")::bigint AS "merchandiseRevenueMinor",SUM(i."unitCostMinor"*i.quantity)::bigint AS "costOfGoodsMinor" FROM "OrderItem" i JOIN "Order" o ON o.id=i."orderId" WHERE o.status IN ('PAID','PROCESSING','SHIPPED','DELIVERED') AND o."paidAt">=${range.from} AND o."paidAt"<${range.to} GROUP BY i."variantId",i.sku ORDER BY units DESC,i.sku ASC LIMIT 100`
    send(res, { source: 'DATABASE', period: range, currency: config.STORE_CURRENCY, items: data })
  },
)
endpoint(
  analyticsRouter,
  {
    method: 'get',
    path: '/analytics/inventory',
    tag: 'Analytics',
    summary: 'Summarize on-hand, reserved, available and low-stock balances',
    permission: 'analytics:read',
    query: z
      .object({ threshold: z.coerce.number().int().min(0).max(1000000).default(15) })
      .strict(),
  },
  async (req, res) => {
    const q = z
      .object({ threshold: z.coerce.number().int().min(0).max(1000000).default(15) })
      .parse(req.query)
    const data = await db.$queryRaw<
      {
        balanceCount: number
        onHand: bigint
        reserved: bigint
        available: bigint
        lowStockCount: number
      }[]
    >`SELECT COUNT(*)::integer AS "balanceCount",COALESCE(SUM(b."onHand"),0)::bigint AS "onHand",COALESCE(SUM(b.reserved),0)::bigint AS reserved,COALESCE(SUM(b."onHand"-b.reserved),0)::bigint AS available,COUNT(*) FILTER (WHERE b."onHand"-b.reserved<=${q.threshold})::integer AS "lowStockCount" FROM "InventoryBalance" b JOIN "Location" l ON l.id=b."locationId" WHERE l.active=true`
    send(res, { source: 'DATABASE', threshold: q.threshold, ...data[0] })
  },
)
endpoint(
  analyticsRouter,
  {
    method: 'get',
    path: '/analytics/customers',
    tag: 'Analytics',
    summary: 'Count actual new and repeat purchasing customers',
    permission: 'analytics:read',
    query: periodQuery,
  },
  async (req, res) => {
    const range = dateRange(periodQuery.parse(req.query))
    const data = await db.$queryRaw<
      { purchasingCustomers: number; repeatPurchasingCustomers: number }[]
    >`SELECT COUNT(*)::integer AS "purchasingCustomers",COUNT(*) FILTER (WHERE orders>1)::integer AS "repeatPurchasingCustomers" FROM (SELECT "customerId",COUNT(*) AS orders FROM "Order" WHERE status IN ('PAID','PROCESSING','SHIPPED','DELIVERED') AND "paidAt">=${range.from} AND "paidAt"<${range.to} GROUP BY "customerId") c`
    send(res, { source: 'DATABASE', period: range, ...data[0] })
  },
)
