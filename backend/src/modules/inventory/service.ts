import { randomUUID } from 'node:crypto'
import type { MovementKind } from '@prisma/client'
import type { Tx } from '../../lib/db.js'
import { AppError } from '../../lib/errors.js'
export interface StockChange {
  variantId: string
  locationId: string
  actorId?: string
  kind: MovementKind
  deltaOnHand: number
  deltaReserved: number
  reason: string
  referenceType: string
  referenceId: string
}
export async function changeStock(tx: Tx, input: StockChange) {
  if (!input.deltaOnHand && !input.deltaReserved)
    throw new AppError(422, 'ZERO_MOVEMENT', 'A stock movement must change quantity.')
  await tx.inventoryBalance.upsert({
    where: { variantId_locationId: { variantId: input.variantId, locationId: input.locationId } },
    create: { id: randomUUID(), variantId: input.variantId, locationId: input.locationId },
    update: {},
  })
  const count =
    await tx.$executeRaw`UPDATE "InventoryBalance" SET "onHand"="onHand"+${input.deltaOnHand}::integer, reserved=reserved+${input.deltaReserved}::integer, version=version+1 WHERE "variantId"=${input.variantId}::uuid AND "locationId"=${input.locationId}::uuid AND "onHand"+${input.deltaOnHand}::integer >= 0 AND reserved+${input.deltaReserved}::integer >= 0 AND "onHand"+${input.deltaOnHand}::integer >= reserved+${input.deltaReserved}::integer`
  if (count !== 1)
    throw new AppError(
      409,
      'INSUFFICIENT_STOCK',
      'The change exceeds available stock or would remove reserved units.',
    )
  return tx.stockMovement.create({
    data: {
      variantId: input.variantId,
      locationId: input.locationId,
      actorId: input.actorId,
      kind: input.kind,
      deltaOnHand: input.deltaOnHand,
      deltaReserved: input.deltaReserved,
      reason: input.reason,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
    },
  })
}
