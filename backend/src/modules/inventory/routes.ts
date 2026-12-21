import { Router } from 'express'
import { MovementKind, Prisma, PurchaseStatus } from '@prisma/client'
import { z } from 'zod'
import { db, transaction } from '../../lib/db.js'
import {
  actor,
  amount,
  audit,
  idempotent,
  idParam,
  key,
  nextNumber,
  pageQuery,
  paged,
  pagination,
  send,
  text,
  uuid,
} from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
import { AppError } from '../../lib/errors.js'
import { config } from '../../config.js'
import { changeStock } from './service.js'
export const inventoryRouter = Router()
const stockQuery = pageQuery
  .extend({ variantId: uuid.optional(), locationId: uuid.optional() })
  .strict()
endpoint(
  inventoryRouter,
  {
    method: 'get',
    path: '/locations',
    tag: 'Inventory',
    summary: 'List stock locations',
    permission: 'inventory:read',
  },
  async (_req, res) => send(res, await db.location.findMany({ orderBy: { name: 'asc' } })),
)
endpoint(
  inventoryRouter,
  {
    method: 'post',
    path: '/locations',
    tag: 'Inventory',
    summary: 'Create a stock location and optionally make it default',
    permission: 'inventory:manage',
    body: z.object({ name: text(100), isDefault: z.boolean().default(false) }).strict(),
    status: 201,
  },
  async (req, res) => {
    send(
      res,
      await transaction(async (tx) => {
        if (req.body.isDefault)
          await tx.location.updateMany({ where: { isDefault: true }, data: { isDefault: false } })
        const location = await tx.location.create({ data: req.body })
        await audit(tx, req, 'location.created', 'Location', location.id)
        return location
      }),
      201,
    )
  },
)
endpoint(
  inventoryRouter,
  {
    method: 'get',
    path: '/inventory',
    tag: 'Inventory',
    summary: 'List stock balances, reservations, and available units',
    permission: 'inventory:read',
    query: stockQuery,
  },
  async (req, res) => {
    const q = stockQuery.parse(req.query)
    const where: Prisma.InventoryBalanceWhereInput = {
      ...(q.variantId ? { variantId: q.variantId } : {}),
      ...(q.locationId ? { locationId: q.locationId } : {}),
      ...(q.q
        ? {
            variant: {
              OR: [
                { sku: { contains: q.q, mode: 'insensitive' } },
                { product: { name: { contains: q.q, mode: 'insensitive' } } },
              ],
            },
          }
        : {}),
    }
    const [data, total] = await db.$transaction([
      db.inventoryBalance.findMany({
        where,
        ...pagination(q),
        include: { variant: { include: { product: { select: { name: true } } } }, location: true },
        orderBy: { id: 'asc' },
      }),
      db.inventoryBalance.count({ where }),
    ])
    paged(
      res,
      data.map((i) => ({ ...i, available: i.onHand - i.reserved })),
      total,
      q,
    )
  },
)
endpoint(
  inventoryRouter,
  {
    method: 'post',
    path: '/inventory/adjustments',
    tag: 'Inventory',
    summary: 'Adjust on-hand stock atomically; Idempotency-Key required',
    permission: 'inventory:manage',
    body: z
      .object({
        variantId: uuid,
        locationId: uuid,
        quantity: z
          .number()
          .int()
          .min(-1000000)
          .max(1000000)
          .refine((v) => v !== 0, 'Quantity must not be zero.'),
        reason: text(300),
      })
      .strict(),
    status: 201,
  },
  async (req, res) => {
    const commandKey = key(req)
    const result = await transaction(async (tx) => {
      await tx.variant.findUniqueOrThrow({ where: { id: req.body.variantId } })
      const location = await tx.location.findUnique({ where: { id: req.body.locationId } })
      if (!location?.active)
        throw new AppError(409, 'LOCATION_UNAVAILABLE', 'Choose an active location.')
      const result = await idempotent(
        tx,
        `inventory.adjust:${actor(req).id}`,
        commandKey,
        req.body,
        async () => {
          const movement = await changeStock(tx, {
            ...req.body,
            actorId: actor(req).id,
            deltaOnHand: req.body.quantity,
            deltaReserved: 0,
            kind: 'ADJUSTMENT',
            referenceType: 'ADJUSTMENT',
            referenceId: commandKey,
          })
          await audit(tx, req, 'inventory.adjusted', 'StockMovement', movement.id, {
            quantity: req.body.quantity,
            variantId: req.body.variantId,
            locationId: req.body.locationId,
          })
          return movement.id
        },
      )
      return {
        ...result,
        movement: await tx.stockMovement.findUnique({ where: { id: result.resourceId } }),
      }
    })
    send(res, result, result.replayed ? 200 : 201)
  },
)
const movementQuery = stockQuery.extend({ kind: z.nativeEnum(MovementKind).optional() }).strict()
endpoint(
  inventoryRouter,
  {
    method: 'get',
    path: '/stock-movements',
    tag: 'Inventory',
    summary: 'Read the append-only stock ledger',
    permission: 'inventory:read',
    query: movementQuery,
  },
  async (req, res) => {
    const q = movementQuery.parse(req.query)
    const where: Prisma.StockMovementWhereInput = {
      ...(q.variantId ? { variantId: q.variantId } : {}),
      ...(q.locationId ? { locationId: q.locationId } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
    }
    const [data, total] = await db.$transaction([
      db.stockMovement.findMany({
        where,
        ...pagination(q),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.stockMovement.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
const supplierInput = z
  .object({
    name: text(150),
    email: z
      .string()
      .trim()
      .email()
      .max(254)
      .transform((v) => v.toLowerCase()),
    phone: text(30).optional(),
    leadDays: z.number().int().min(0).max(365).default(0),
    active: z.boolean().default(true),
  })
  .strict()
endpoint(
  inventoryRouter,
  {
    method: 'get',
    path: '/suppliers',
    tag: 'Suppliers',
    summary: 'List suppliers',
    permission: 'suppliers:manage',
    query: pageQuery,
  },
  async (req, res) => {
    const q = pageQuery.parse(req.query)
    const where: Prisma.SupplierWhereInput = q.q
      ? { name: { contains: q.q, mode: 'insensitive' } }
      : {}
    const [data, total] = await db.$transaction([
      db.supplier.findMany({ where, ...pagination(q), orderBy: { name: 'asc' } }),
      db.supplier.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  inventoryRouter,
  {
    method: 'post',
    path: '/suppliers',
    tag: 'Suppliers',
    summary: 'Create a supplier',
    permission: 'suppliers:manage',
    body: supplierInput,
    status: 201,
  },
  async (req, res) =>
    send(
      res,
      await transaction(async (tx) => {
        const supplier = await tx.supplier.create({ data: req.body })
        await audit(tx, req, 'supplier.created', 'Supplier', supplier.id)
        return supplier
      }),
      201,
    ),
)
endpoint(
  inventoryRouter,
  {
    method: 'patch',
    path: '/suppliers/:id',
    tag: 'Suppliers',
    summary: 'Update or deactivate a supplier',
    permission: 'suppliers:manage',
    body: supplierInput.partial().refine((v) => Object.keys(v).length > 0),
  },
  async (req, res) => {
    const id = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const supplier = await tx.supplier.update({ where: { id }, data: req.body })
        await audit(tx, req, 'supplier.updated', 'Supplier', id)
        return supplier
      }),
    )
  },
)
const poInput = z
  .object({
    supplierId: uuid,
    locationId: uuid,
    items: z
      .array(
        z
          .object({
            variantId: uuid,
            quantity: z.number().int().min(1).max(10000),
            unitCostMinor: amount,
          })
          .strict(),
      )
      .min(1)
      .max(50)
      .refine(
        (items) => new Set(items.map((i) => i.variantId)).size === items.length,
        'Use one line per variant.',
      ),
  })
  .strict()
const poQuery = pageQuery
  .extend({ status: z.nativeEnum(PurchaseStatus).optional(), supplierId: uuid.optional() })
  .strict()
endpoint(
  inventoryRouter,
  {
    method: 'get',
    path: '/purchase-orders',
    tag: 'Purchasing',
    summary: 'List purchase orders',
    permission: 'purchases:manage',
    query: poQuery,
  },
  async (req, res) => {
    const q = poQuery.parse(req.query)
    const where: Prisma.PurchaseOrderWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.supplierId ? { supplierId: q.supplierId } : {}),
    }
    const [data, total] = await db.$transaction([
      db.purchaseOrder.findMany({
        where,
        ...pagination(q),
        include: { supplier: true, location: true, _count: { select: { items: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.purchaseOrder.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  inventoryRouter,
  {
    method: 'post',
    path: '/purchase-orders',
    tag: 'Purchasing',
    summary: 'Create a draft purchase order; stock is unchanged',
    permission: 'purchases:manage',
    body: poInput,
    status: 201,
  },
  async (req, res) => {
    const input = req.body as z.infer<typeof poInput>
    send(
      res,
      await transaction(async (tx) => {
        const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId } })
        const location = await tx.location.findUnique({ where: { id: input.locationId } })
        if (!supplier?.active || !location?.active)
          throw new AppError(409, 'INACTIVE_REFERENCE', 'Choose an active supplier and location.')
        const variants = await tx.variant.findMany({
          where: { id: { in: input.items.map((i) => i.variantId) } },
        })
        if (
          variants.length !== input.items.length ||
          variants.some((v) => v.currency !== config.STORE_CURRENCY)
        )
          throw new AppError(
            422,
            'INVALID_VARIANTS',
            'All variants must exist and use the store currency.',
          )
        const purchase = await tx.purchaseOrder.create({
          data: {
            supplierId: input.supplierId,
            locationId: input.locationId,
            createdById: actor(req).id,
            number: await nextNumber(tx, 'BMPO'),
            currency: config.STORE_CURRENCY,
            totalMinor: input.items.reduce(
              (s, i) => s + BigInt(i.unitCostMinor) * BigInt(i.quantity),
              0n,
            ),
            items: {
              create: input.items.map((i) => ({ ...i, unitCostMinor: BigInt(i.unitCostMinor) })),
            },
          },
          include: { items: true },
        })
        await audit(tx, req, 'purchase.created', 'PurchaseOrder', purchase.id)
        return purchase
      }),
      201,
    )
  },
)
endpoint(
  inventoryRouter,
  {
    method: 'get',
    path: '/purchase-orders/:id',
    tag: 'Purchasing',
    summary: 'Read purchase order lines and receipt history',
    permission: 'purchases:manage',
  },
  async (req, res) => {
    const purchase = await db.purchaseOrder.findUnique({
      where: { id: idParam(req) },
      include: {
        supplier: true,
        location: true,
        items: { include: { variant: { include: { product: { select: { name: true } } } } } },
        receipts: { include: { items: true } },
      },
    })
    if (!purchase) throw new AppError(404, 'NOT_FOUND', 'The purchase order was not found.')
    send(res, purchase)
  },
)
endpoint(
  inventoryRouter,
  {
    method: 'post',
    path: '/purchase-orders/:id/status',
    tag: 'Purchasing',
    summary: 'Submit a draft or cancel an unreceived purchase order',
    permission: 'purchases:manage',
    body: z.object({ status: z.enum(['ORDERED', 'CANCELLED']) }).strict(),
  },
  async (req, res) => {
    const id = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const purchase = await tx.purchaseOrder.findUniqueOrThrow({
          where: { id },
          include: { items: true },
        })
        const next = req.body.status as 'ORDERED' | 'CANCELLED'
        if (purchase.status === next) return purchase
        if (
          (next === 'ORDERED' && purchase.status !== 'DRAFT') ||
          (next === 'CANCELLED' &&
            (!['DRAFT', 'ORDERED'].includes(purchase.status) ||
              purchase.items.some((i) => i.receivedQuantity > 0)))
        )
          throw new AppError(
            409,
            'INVALID_PURCHASE_TRANSITION',
            'This purchase order cannot make that transition.',
          )
        const updated = await tx.purchaseOrder.update({ where: { id }, data: { status: next } })
        await audit(tx, req, 'purchase.status_changed', 'PurchaseOrder', id, { status: next })
        return updated
      }),
    )
  },
)
const receiptInput = z
  .object({
    reference: text(100),
    items: z
      .array(
        z.object({ purchaseItemId: uuid, quantity: z.number().int().min(1).max(10000) }).strict(),
      )
      .min(1)
      .max(50)
      .refine(
        (items) => new Set(items.map((i) => i.purchaseItemId)).size === items.length,
        'Use one receipt line per purchase item.',
      ),
  })
  .strict()
endpoint(
  inventoryRouter,
  {
    method: 'post',
    path: '/purchase-orders/:id/receipts',
    tag: 'Purchasing',
    summary: 'Receive stock transactionally; Idempotency-Key required',
    permission: 'purchases:manage',
    body: receiptInput,
    status: 201,
  },
  async (req, res) => {
    const id = idParam(req)
    const commandKey = key(req)
    const input = req.body as z.infer<typeof receiptInput>
    const result = await transaction(async (tx) => {
      const command = await idempotent(
        tx,
        `purchase.receive:${id}`,
        commandKey,
        input,
        async () => {
          const purchase = await tx.purchaseOrder.findUniqueOrThrow({
            where: { id },
            include: { items: true, location: true },
          })
          if (
            !['ORDERED', 'PARTIALLY_RECEIVED'].includes(purchase.status) ||
            !purchase.location.active
          )
            throw new AppError(
              409,
              'PURCHASE_NOT_RECEIVABLE',
              'Only an active ordered purchase can receive stock.',
            )
          for (const received of input.items) {
            const line = purchase.items.find((i) => i.id === received.purchaseItemId)
            if (!line || line.receivedQuantity + received.quantity > line.quantity)
              throw new AppError(
                409,
                'OVER_RECEIPT',
                'Receipt quantity exceeds the remaining ordered quantity.',
              )
          }
          const receipt = await tx.goodsReceipt.create({
            data: {
              purchaseOrderId: id,
              reference: input.reference,
              items: { create: input.items },
            },
          })
          for (const received of [...input.items].sort((a, b) =>
            a.purchaseItemId.localeCompare(b.purchaseItemId),
          )) {
            const line = purchase.items.find((i) => i.id === received.purchaseItemId)!
            await tx.purchaseOrderItem.update({
              where: { id: line.id },
              data: { receivedQuantity: { increment: received.quantity } },
            })
            await changeStock(tx, {
              variantId: line.variantId,
              locationId: purchase.locationId,
              actorId: actor(req).id,
              kind: 'RECEIPT',
              deltaOnHand: received.quantity,
              deltaReserved: 0,
              reason: `Purchase receipt ${input.reference}`,
              referenceType: 'GOODS_RECEIPT',
              referenceId: receipt.id,
            })
          }
          const lines = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: id } })
          await tx.purchaseOrder.update({
            where: { id },
            data: {
              status: lines.every((i) => i.receivedQuantity === i.quantity)
                ? 'RECEIVED'
                : 'PARTIALLY_RECEIVED',
            },
          })
          await audit(tx, req, 'purchase.received', 'GoodsReceipt', receipt.id, {
            purchaseOrderId: id,
          })
          return receipt.id
        },
      )
      return {
        ...command,
        receipt: await tx.goodsReceipt.findUnique({
          where: { id: command.resourceId },
          include: { items: true },
        }),
      }
    })
    send(res, result, result.replayed ? 200 : 201)
  },
)
