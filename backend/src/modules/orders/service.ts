import { randomUUID } from 'node:crypto'
import type { Order, OrderItem } from '@prisma/client'
import { db, transaction, type Tx } from '../../lib/db.js'
import { changeStock } from '../inventory/service.js'
export type ReservedOrder = Order & { items: OrderItem[] }
export async function releaseReservation(
  tx: Tx,
  order: ReservedOrder,
  status: 'EXPIRED' | 'CANCELLED',
  actorId?: string,
  requestId = `worker:${randomUUID()}`,
) {
  if (order.status !== 'AWAITING_PAYMENT') return false
  for (const item of [...order.items].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
    if (!item.reserved) continue
    await changeStock(tx, {
      variantId: item.variantId,
      locationId: order.locationId,
      actorId,
      kind: 'RELEASE',
      deltaOnHand: 0,
      deltaReserved: -item.quantity,
      reason: status === 'EXPIRED' ? 'Checkout reservation expired' : 'Unpaid order cancelled',
      referenceType: 'ORDER',
      referenceId: order.id,
    })
  }
  await tx.orderItem.updateMany({
    where: { orderId: order.id, reserved: true },
    data: { reserved: false },
  })
  await tx.order.update({ where: { id: order.id }, data: { status } })
  await tx.auditLog.create({
    data: {
      actorId,
      action: status === 'EXPIRED' ? 'order.expired' : 'order.cancelled',
      entityType: 'Order',
      entityId: order.id,
      requestId,
    },
  })
  return true
}
export async function expireOrders(limit = 100) {
  const candidates = await db.order.findMany({
    where: { status: 'AWAITING_PAYMENT', expiresAt: { lte: new Date() } },
    select: { id: true },
    orderBy: { expiresAt: 'asc' },
    take: Math.min(limit, 1000),
  })
  let expired = 0
  for (const candidate of candidates) {
    const changed = await transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: candidate.id },
        include: { items: true },
      })
      if (!order || order.status !== 'AWAITING_PAYMENT' || order.expiresAt > new Date())
        return false
      return releaseReservation(tx, order, 'EXPIRED')
    })
    if (changed) expired++
  }
  return { checked: candidates.length, expired }
}
export function redactOrder<T extends { items: OrderItem[] }>(order: T) {
  return { ...order, items: order.items.map(({ unitCostMinor: _cost, ...item }) => item) }
}
