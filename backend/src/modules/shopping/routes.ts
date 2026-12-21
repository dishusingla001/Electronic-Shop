import { Router } from 'express'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { db, transaction } from '../../lib/db.js'
import {
  actor,
  audit,
  idParam,
  lineTotals,
  pageQuery,
  paged,
  pagination,
  send,
} from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
import { AppError } from '../../lib/errors.js'
export const shoppingRouter = Router()
export const cartVariantSelect = {
  id: true,
  name: true,
  sku: true,
  active: true,
  priceMinor: true,
  currency: true,
  taxRateBps: true,
  product: {
    select: {
      id: true,
      name: true,
      slug: true,
      active: true,
      category: { select: { active: true } },
      media: { orderBy: { position: 'asc' }, take: 1, select: { url: true, alt: true } },
    },
  },
  inventory: {
    where: { location: { active: true, isDefault: true } },
    select: { onHand: true, reserved: true },
  },
} satisfies Prisma.VariantSelect
function formatVariant(v: Prisma.VariantGetPayload<{ select: typeof cartVariantSelect }>) {
  const { inventory, ...variant } = v
  return { ...variant, available: inventory.reduce((s, i) => s + i.onHand - i.reserved, 0) }
}
endpoint(
  shoppingRouter,
  {
    method: 'get',
    path: '/cart',
    tag: 'Cart',
    summary: 'Read your cart with current server prices; stock is not reserved',
    auth: true,
  },
  async (req, res) => {
    const cart = await db.cart.findUnique({
      where: { userId: actor(req).id },
      include: {
        items: {
          include: { variant: { select: cartVariantSelect } },
          orderBy: { variantId: 'asc' },
        },
      },
    })
    const items = (cart?.items || []).map((i) => ({
      variant: formatVariant(i.variant),
      quantity: i.quantity,
      ...lineTotals(i.variant.priceMinor, i.quantity, i.variant.taxRateBps),
    }))
    send(res, {
      id: cart?.id || null,
      items,
      subtotalMinor: items.reduce((s, i) => s + i.subtotalMinor, 0n),
      taxMinor: items.reduce((s, i) => s + i.taxMinor, 0n),
      totalMinor: items.reduce((s, i) => s + i.totalMinor, 0n),
      priceSource: 'CURRENT_CATALOG',
      stockReserved: false,
    })
  },
)
endpoint(
  shoppingRouter,
  {
    method: 'put',
    path: '/cart/items/:id',
    tag: 'Cart',
    summary: 'Set the quantity of a variant in your cart',
    auth: true,
    body: z.object({ quantity: z.number().int().min(1).max(99) }).strict(),
  },
  async (req, res) => {
    const variantId = idParam(req)
    const result = await transaction(async (tx) => {
      const variant = await tx.variant.findFirst({
        where: {
          id: variantId,
          active: true,
          product: { active: true, category: { active: true } },
        },
        select: cartVariantSelect,
      })
      if (!variant) throw new AppError(404, 'NOT_FOUND', 'The product variant is unavailable.')
      const available = variant.inventory.reduce((sum, i) => sum + i.onHand - i.reserved, 0)
      if (req.body.quantity > available)
        throw new AppError(
          409,
          'INSUFFICIENT_STOCK',
          'The requested quantity is not currently available.',
        )
      const cart = await tx.cart.upsert({
        where: { userId: actor(req).id },
        create: { userId: actor(req).id },
        update: { updatedAt: new Date() },
      })
      const existing = await tx.cartItem.findUnique({
        where: { cartId_variantId: { cartId: cart.id, variantId } },
      })
      if (!existing && (await tx.cartItem.count({ where: { cartId: cart.id } })) >= 50)
        throw new AppError(409, 'CART_LIMIT', 'A cart can contain up to 50 variants.')
      const item = await tx.cartItem.upsert({
        where: { cartId_variantId: { cartId: cart.id, variantId } },
        create: { cartId: cart.id, variantId, quantity: req.body.quantity },
        update: { quantity: req.body.quantity },
      })
      await audit(tx, req, 'cart.item_set', 'Cart', cart.id, { variantId, quantity: item.quantity })
      return item
    })
    send(res, result)
  },
)
endpoint(
  shoppingRouter,
  {
    method: 'delete',
    path: '/cart/items/:id',
    tag: 'Cart',
    summary: 'Remove a variant only from your own cart',
    auth: true,
    status: 204,
  },
  async (req, res) => {
    const variantId = idParam(req)
    await transaction(async (tx) => {
      const cart = await tx.cart.findUnique({ where: { userId: actor(req).id } })
      if (cart) {
        await tx.cartItem.deleteMany({ where: { cartId: cart.id, variantId } })
        await audit(tx, req, 'cart.item_removed', 'Cart', cart.id, { variantId })
      }
    })
    res.status(204).end()
  },
)
endpoint(
  shoppingRouter,
  {
    method: 'delete',
    path: '/cart',
    tag: 'Cart',
    summary: 'Clear only your own cart',
    auth: true,
    status: 204,
  },
  async (req, res) => {
    await transaction(async (tx) => {
      const cart = await tx.cart.findUnique({ where: { userId: actor(req).id } })
      if (cart) {
        await tx.cartItem.deleteMany({ where: { cartId: cart.id } })
        await audit(tx, req, 'cart.cleared', 'Cart', cart.id)
      }
    })
    res.status(204).end()
  },
)
endpoint(
  shoppingRouter,
  {
    method: 'get',
    path: '/wishlist',
    tag: 'Wishlist',
    summary: 'List your saved, active product variants',
    auth: true,
    query: pageQuery,
  },
  async (req, res) => {
    const q = pageQuery.parse(req.query)
    const where: Prisma.WishlistItemWhereInput = {
      userId: actor(req).id,
      variant: { active: true, product: { active: true, category: { active: true } } },
    }
    const [data, total] = await db.$transaction([
      db.wishlistItem.findMany({
        where,
        ...pagination(q),
        include: { variant: { select: cartVariantSelect } },
        orderBy: [{ createdAt: 'desc' }, { variantId: 'asc' }],
      }),
      db.wishlistItem.count({ where }),
    ])
    paged(
      res,
      data.map((i) => ({ ...i, variant: formatVariant(i.variant) })),
      total,
      q,
    )
  },
)
endpoint(
  shoppingRouter,
  {
    method: 'put',
    path: '/wishlist/items/:id',
    tag: 'Wishlist',
    summary: 'Save an available product variant to your wishlist',
    auth: true,
  },
  async (req, res) => {
    const variantId = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const variant = await tx.variant.findFirst({
          where: {
            id: variantId,
            active: true,
            product: { active: true, category: { active: true } },
          },
        })
        if (!variant) throw new AppError(404, 'NOT_FOUND', 'The product variant was not found.')
        const existing = await tx.wishlistItem.findUnique({
          where: { userId_variantId: { userId: actor(req).id, variantId } },
        })
        if (!existing && (await tx.wishlistItem.count({ where: { userId: actor(req).id } })) >= 200)
          throw new AppError(409, 'WISHLIST_LIMIT', 'You can save up to 200 variants.')
        const item = await tx.wishlistItem.upsert({
          where: { userId_variantId: { userId: actor(req).id, variantId } },
          create: { userId: actor(req).id, variantId },
          update: {},
        })
        await audit(tx, req, 'wishlist.item_saved', 'Variant', variantId)
        return item
      }),
    )
  },
)
endpoint(
  shoppingRouter,
  {
    method: 'delete',
    path: '/wishlist/items/:id',
    tag: 'Wishlist',
    summary: 'Remove a variant only from your own wishlist',
    auth: true,
    status: 204,
  },
  async (req, res) => {
    const variantId = idParam(req)
    await transaction(async (tx) => {
      await tx.wishlistItem.deleteMany({ where: { userId: actor(req).id, variantId } })
      await audit(tx, req, 'wishlist.item_removed', 'Variant', variantId)
    })
    res.status(204).end()
  },
)
