import { Router } from 'express'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { config } from '../../config.js'
import { db, transaction } from '../../lib/db.js'
import {
  amount,
  audit,
  idParam,
  pageQuery,
  paged,
  pagination,
  safeUrl,
  send,
  text,
  uuid,
} from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
import { AppError } from '../../lib/errors.js'
const slug = z
  .string()
  .min(1)
  .max(150)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
const attributes = z
  .record(z.string().regex(/^[a-zA-Z0-9 _-]{1,60}$/), text(200))
  .refine((v) => Object.keys(v).length <= 20, 'At most 20 attributes are allowed.')
const variantInput = z
  .object({
    sku: text(100),
    name: text(100),
    gtin: z
      .string()
      .regex(/^\d{8,14}$/)
      .optional(),
    priceMinor: amount,
    costMinor: amount.default(0),
    currency: z.literal(config.STORE_CURRENCY).default(config.STORE_CURRENCY),
    taxRateBps: z.number().int().min(0).max(10000).default(0),
    attributes: attributes.default({}),
    active: z.boolean().default(true),
  })
  .strict()
const productInput = z
  .object({
    name: text(150),
    slug,
    description: text(5000),
    categoryId: uuid,
    brandId: uuid,
    active: z.boolean().default(true),
  })
  .strict()
const categoryInput = z
  .object({
    name: text(80).transform((v) => v.replace(/\s+/g, ' ')),
    slug: slug.max(100),
    parentId: uuid.nullable().optional(),
    active: z.boolean().default(true),
  })
  .strict()
export const publicProductSelect = {
  id: true,
  name: true,
  slug: true,
  description: true,
  createdAt: true,
  updatedAt: true,
  category: { select: { id: true, name: true, slug: true } },
  brand: { select: { id: true, name: true, slug: true } },
  media: { select: { url: true, alt: true, position: true }, orderBy: { position: 'asc' } },
  variants: {
    where: { active: true },
    select: {
      id: true,
      sku: true,
      name: true,
      gtin: true,
      priceMinor: true,
      currency: true,
      taxRateBps: true,
      attributes: { select: { key: true, value: true } },
      inventory: {
        where: { location: { active: true, isDefault: true } },
        select: { onHand: true, reserved: true },
      },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.ProductSelect
export function publicProduct(
  product: Prisma.ProductGetPayload<{ select: typeof publicProductSelect }>,
) {
  return {
    ...product,
    variants: product.variants.map(({ inventory, ...v }) => ({
      ...v,
      available: inventory.reduce((sum, i) => sum + i.onHand - i.reserved, 0),
    })),
  }
}
export const catalogRouter = Router()
endpoint(
  catalogRouter,
  {
    method: 'get',
    path: '/categories',
    tag: 'Catalog',
    summary: 'List active categories',
    query: pageQuery,
  },
  async (req, res) => {
    const q = pageQuery.parse(req.query)
    const where: Prisma.CategoryWhereInput = {
      active: true,
      ...(q.q ? { name: { contains: q.q, mode: 'insensitive' } } : {}),
    }
    const [data, total] = await db.$transaction([
      db.category.findMany({ where, ...pagination(q), orderBy: { name: 'asc' } }),
      db.category.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  catalogRouter,
  {
    method: 'post',
    path: '/categories',
    tag: 'Catalog',
    summary: 'Create a category',
    permission: 'catalog:manage',
    body: categoryInput,
    status: 201,
  },
  async (req, res) => {
    send(
      res,
      await transaction(async (tx) => {
        if (
          req.body.parentId &&
          !(await tx.category.findUnique({ where: { id: req.body.parentId } }))
        )
          throw new AppError(404, 'NOT_FOUND', 'The parent category was not found.')
        if (
          await tx.category.findFirst({
            where: {
              parentId: req.body.parentId || null,
              active: true,
              name: { equals: req.body.name, mode: 'insensitive' },
            },
          })
        )
          throw new AppError(409, 'CATEGORY_NAME_EXISTS', 'That name already exists in this group.')
        const category = await tx.category.create({ data: req.body })
        await audit(tx, req, 'category.created', 'Category', category.id)
        return category
      }),
      201,
    )
  },
)
endpoint(
  catalogRouter,
  {
    method: 'patch',
    path: '/categories/:id',
    tag: 'Catalog',
    summary: 'Update or deactivate a category; cycles are rejected',
    permission: 'catalog:manage',
    body: categoryInput.partial().refine((v) => Object.keys(v).length > 0),
  },
  async (req, res) => {
    const id = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const existing = await tx.category.findUniqueOrThrow({ where: { id } })
        if (
          req.body.active !== false &&
          (await tx.category.findFirst({
            where: {
              id: { not: id },
              parentId: req.body.parentId === undefined ? existing.parentId : req.body.parentId,
              active: true,
              name: { equals: req.body.name || existing.name, mode: 'insensitive' },
            },
          }))
        )
          throw new AppError(409, 'CATEGORY_NAME_EXISTS', 'That name already exists in this group.')
        let parentId = req.body.parentId as string | null | undefined
        let depth = 0
        while (parentId) {
          if (parentId === id || depth++ >= 20)
            throw new AppError(
              409,
              'CATEGORY_CYCLE',
              'The category hierarchy would contain a cycle or exceed 20 levels.',
            )
          const parent = await tx.category.findUnique({ where: { id: parentId } })
          if (!parent) throw new AppError(404, 'NOT_FOUND', 'The parent category was not found.')
          parentId = parent.parentId
        }
        const category = await tx.category.update({ where: { id }, data: req.body })
        await audit(tx, req, 'category.updated', 'Category', id)
        return category
      }),
    )
  },
)
endpoint(
  catalogRouter,
  {
    method: 'get',
    path: '/brands',
    tag: 'Catalog',
    summary: 'List product brands',
    query: pageQuery,
  },
  async (req, res) => {
    const q = pageQuery.parse(req.query)
    const where: Prisma.BrandWhereInput = q.q
      ? { name: { contains: q.q, mode: 'insensitive' } }
      : {}
    const [data, total] = await db.$transaction([
      db.brand.findMany({ where, ...pagination(q), orderBy: { name: 'asc' } }),
      db.brand.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  catalogRouter,
  {
    method: 'post',
    path: '/brands',
    tag: 'Catalog',
    summary: 'Create a brand',
    permission: 'catalog:manage',
    body: z.object({ name: text(80), slug: slug.max(100) }).strict(),
    status: 201,
  },
  async (req, res) => {
    send(
      res,
      await transaction(async (tx) => {
        const brand = await tx.brand.create({ data: req.body })
        await audit(tx, req, 'brand.created', 'Brand', brand.id)
        return brand
      }),
      201,
    )
  },
)
const productQuery = pageQuery
  .extend({
    categoryId: uuid.optional(),
    brandId: uuid.optional(),
    minPriceMinor: z.coerce.number().int().min(0).max(1000000000000).optional(),
    maxPriceMinor: z.coerce.number().int().min(0).max(1000000000000).optional(),
    sort: z.enum(['newest', 'name']).default('newest'),
  })
  .strict()
  .refine(
    (v) =>
      v.minPriceMinor === undefined ||
      v.maxPriceMinor === undefined ||
      v.minPriceMinor <= v.maxPriceMinor,
    'Minimum price cannot exceed maximum price.',
  )
endpoint(
  catalogRouter,
  {
    method: 'get',
    path: '/products',
    tag: 'Catalog',
    summary: 'Search active products with public-safe fields',
    query: productQuery,
  },
  async (req, res) => {
    const q = productQuery.parse(req.query)
    const where: Prisma.ProductWhereInput = {
      active: true,
      category: { active: true },
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.brandId ? { brandId: q.brandId } : {}),
      variants: {
        some: {
          active: true,
          ...(q.minPriceMinor !== undefined || q.maxPriceMinor !== undefined
            ? {
                priceMinor: {
                  ...(q.minPriceMinor !== undefined ? { gte: BigInt(q.minPriceMinor) } : {}),
                  ...(q.maxPriceMinor !== undefined ? { lte: BigInt(q.maxPriceMinor) } : {}),
                },
              }
            : {}),
        },
      },
      ...(q.q
        ? {
            OR: [
              { name: { contains: q.q, mode: 'insensitive' } },
              { brand: { name: { contains: q.q, mode: 'insensitive' } } },
              { variants: { some: { sku: { contains: q.q, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    }
    const [data, total] = await db.$transaction([
      db.product.findMany({
        where,
        ...pagination(q),
        select: publicProductSelect,
        orderBy:
          q.sort === 'name'
            ? [{ name: 'asc' }, { id: 'asc' }]
            : [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.product.count({ where }),
    ])
    paged(res, data.map(publicProduct), total, q)
  },
)
endpoint(
  catalogRouter,
  {
    method: 'get',
    path: '/products/:id',
    tag: 'Catalog',
    summary: 'Read an active product without exposing cost data',
  },
  async (req, res) => {
    const product = await db.product.findFirst({
      where: {
        id: idParam(req),
        active: true,
        category: { active: true },
        variants: { some: { active: true } },
      },
      select: publicProductSelect,
    })
    if (!product) throw new AppError(404, 'NOT_FOUND', 'The product was not found.')
    send(res, publicProduct(product))
  },
)
endpoint(
  catalogRouter,
  {
    method: 'get',
    path: '/admin/products',
    tag: 'Catalog',
    summary: 'List staff catalog including inactive products and unit costs',
    permission: 'catalog:manage',
    query: pageQuery,
  },
  async (req, res) => {
    const q = pageQuery.parse(req.query)
    const where: Prisma.ProductWhereInput = q.q
      ? { name: { contains: q.q, mode: 'insensitive' } }
      : {}
    const [data, total] = await db.$transaction([
      db.product.findMany({
        where,
        ...pagination(q),
        include: {
          variants: { include: { attributes: true } },
          category: true,
          brand: true,
          media: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.product.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  catalogRouter,
  {
    method: 'post',
    path: '/products',
    tag: 'Catalog',
    summary: 'Create a product and normalized SKU variants',
    permission: 'catalog:manage',
    body: productInput
      .extend({
        variants: z
          .array(variantInput)
          .min(1)
          .max(50)
          .refine(
            (v) => new Set(v.map((i) => i.sku)).size === v.length,
            'SKU identifiers must be unique.',
          ),
      })
      .strict(),
    status: 201,
  },
  async (req, res) => {
    const input = req.body as z.infer<typeof productInput> & {
      variants: z.infer<typeof variantInput>[]
    }
    const { variants, ...product } = input
    const result = await transaction(async (tx) => {
      const created = await tx.product.create({
        data: {
          ...product,
          variants: {
            create: variants.map(({ attributes, priceMinor, costMinor, ...v }) => ({
              ...v,
              priceMinor: BigInt(priceMinor),
              costMinor: BigInt(costMinor),
              attributes: {
                create: Object.entries(attributes).map(([key, value]) => ({ key, value })),
              },
            })),
          },
        },
        include: { variants: { include: { attributes: true } } },
      })
      await audit(tx, req, 'product.created', 'Product', created.id)
      return created
    })
    send(res, result, 201)
  },
)
endpoint(
  catalogRouter,
  {
    method: 'patch',
    path: '/products/:id',
    tag: 'Catalog',
    summary: 'Update product metadata or deactivate it',
    permission: 'catalog:manage',
    body: productInput.partial().refine((v) => Object.keys(v).length > 0),
  },
  async (req, res) => {
    const id = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const product = await tx.product.update({ where: { id }, data: req.body })
        await audit(tx, req, 'product.updated', 'Product', id)
        return product
      }),
    )
  },
)
endpoint(
  catalogRouter,
  {
    method: 'post',
    path: '/products/:id/variants',
    tag: 'Catalog',
    summary: 'Add a sellable SKU without directly changing stock',
    permission: 'catalog:manage',
    body: variantInput,
    status: 201,
  },
  async (req, res) => {
    const productId = idParam(req)
    const { attributes, priceMinor, costMinor, ...data } = req.body as z.infer<typeof variantInput>
    send(
      res,
      await transaction(async (tx) => {
        await tx.product.findUniqueOrThrow({ where: { id: productId } })
        if ((await tx.variant.count({ where: { productId } })) >= 50)
          throw new AppError(409, 'VARIANT_LIMIT', 'A product can have up to 50 variants.')
        const variant = await tx.variant.create({
          data: {
            ...data,
            productId,
            priceMinor: BigInt(priceMinor),
            costMinor: BigInt(costMinor),
            attributes: {
              create: Object.entries(attributes).map(([key, value]) => ({ key, value })),
            },
          },
          include: { attributes: true },
        })
        await audit(tx, req, 'variant.created', 'Variant', variant.id)
        return variant
      }),
      201,
    )
  },
)
endpoint(
  catalogRouter,
  {
    method: 'patch',
    path: '/variants/:id',
    tag: 'Catalog',
    summary: 'Update SKU attributes, price, tax, cost, or active state',
    permission: 'catalog:manage',
    body: variantInput.partial().refine((v) => Object.keys(v).length > 0),
  },
  async (req, res) => {
    const id = idParam(req)
    const { attributes, priceMinor, costMinor, ...data } = req.body as Partial<
      z.infer<typeof variantInput>
    >
    send(
      res,
      await transaction(async (tx) => {
        await tx.variant.findUniqueOrThrow({ where: { id } })
        if (attributes) {
          await tx.variantAttribute.deleteMany({ where: { variantId: id } })
          await tx.variantAttribute.createMany({
            data: Object.entries(attributes).map(([key, value]) => ({ variantId: id, key, value })),
          })
        }
        const variant = await tx.variant.update({
          where: { id },
          data: {
            ...data,
            ...(priceMinor !== undefined ? { priceMinor: BigInt(priceMinor) } : {}),
            ...(costMinor !== undefined ? { costMinor: BigInt(costMinor) } : {}),
          },
          include: { attributes: true },
        })
        await audit(tx, req, 'variant.updated', 'Variant', id)
        return variant
      }),
    )
  },
)
endpoint(
  catalogRouter,
  {
    method: 'put',
    path: '/products/:id/media',
    tag: 'Catalog',
    summary: 'Replace ordered product image references',
    permission: 'catalog:manage',
    body: z
      .object({
        images: z
          .array(
            z
              .object({ url: z.string().url().max(2000).transform(safeUrl), alt: text(200) })
              .strict(),
          )
          .max(12),
      })
      .strict(),
  },
  async (req, res) => {
    const id = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        await tx.product.findUniqueOrThrow({ where: { id } })
        await tx.productMedia.deleteMany({ where: { productId: id } })
        await tx.productMedia.createMany({
          data: (req.body.images as { url: string; alt: string }[]).map((image, position) => ({
            ...image,
            position,
            productId: id,
          })),
        })
        await audit(tx, req, 'product.media_replaced', 'Product', id)
        return tx.productMedia.findMany({ where: { productId: id }, orderBy: { position: 'asc' } })
      }),
    )
  },
)
