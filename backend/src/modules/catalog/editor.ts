import { Router } from 'express'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { transaction } from '../../lib/db.js'
import {
  actor,
  amount,
  audit,
  idempotent,
  idParam,
  key,
  safeUrl,
  send,
  text,
  uuid,
} from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
import { AppError } from '../../lib/errors.js'
import { config } from '../../config.js'
export const catalogEditorRouter = Router()
const input = z
  .object({
    productId: uuid.optional(),
    variantId: uuid.optional(),
    name: text(150),
    brandName: text(80),
    categoryId: uuid,
    description: text(5000),
    sku: text(100),
    variantName: text(100),
    priceMinor: amount,
    costMinor: amount,
    taxRateBps: z.number().int().min(0).max(10000),
    active: z.boolean(),
    attributes: z
      .record(z.string().regex(/^[a-zA-Z0-9 _-]{1,60}$/), text(200))
      .refine((v) => Object.keys(v).length <= 20),
    imageUrl: z.union([z.literal(''), z.string().url().max(2000).transform(safeUrl)]).optional(),
  })
  .strict()
  .refine(
    (v) => !!v.productId === !!v.variantId,
    'Supply both product and variant identifiers when editing.',
  )
endpoint(
  catalogEditorRouter,
  {
    method: 'post',
    path: '/admin/catalog-items',
    tag: 'Catalog',
    summary: 'Save product and SKU atomically without changing inventory; Idempotency-Key required',
    permission: 'catalog:manage',
    body: input,
  },
  async (req, res) => {
    const data = req.body as z.infer<typeof input>
    const result = await transaction(async (tx) => {
      const command = await idempotent(
        tx,
        `catalog.editor:${actor(req).id}`,
        key(req),
        data,
        async () => {
          const category = await tx.category.findUnique({ where: { id: data.categoryId } })
          if (!category?.active)
            throw new AppError(409, 'CATEGORY_UNAVAILABLE', 'Choose an active category.')
          if (
            data.variantId &&
            !(await tx.variant.findFirst({
              where: { id: data.variantId, productId: data.productId },
            }))
          )
            throw new AppError(404, 'NOT_FOUND', 'This product variant was not found.')
          const brand = await tx.brand.upsert({
            where: { name: data.brandName },
            create: { name: data.brandName, slug: `brand-${randomUUID()}` },
            update: {},
          })
          const metadata = {
            name: data.name,
            description: data.description,
            brandId: brand.id,
            categoryId: data.categoryId,
            active: data.active,
          }
          const product = data.productId
            ? await tx.product.update({ where: { id: data.productId }, data: metadata })
            : await tx.product.create({ data: { ...metadata, slug: `product-${randomUUID()}` } })
          const variantData = {
            name: data.variantName,
            sku: data.sku,
            priceMinor: BigInt(data.priceMinor),
            costMinor: BigInt(data.costMinor),
            taxRateBps: data.taxRateBps,
            active: data.active,
          }
          const variant = data.variantId
            ? await tx.variant.update({ where: { id: data.variantId }, data: variantData })
            : await tx.variant.create({
                data: { ...variantData, productId: product.id, currency: config.STORE_CURRENCY },
              })
          await tx.variantAttribute.deleteMany({ where: { variantId: variant.id } })
          await tx.variantAttribute.createMany({
            data: Object.entries(data.attributes).map(([key, value]) => ({
              variantId: variant.id,
              key,
              value,
            })),
          })
          if (data.imageUrl !== undefined) {
            await tx.productMedia.deleteMany({ where: { productId: product.id } })
            if (data.imageUrl)
              await tx.productMedia.create({
                data: { productId: product.id, url: data.imageUrl, alt: data.name, position: 0 },
              })
          }
          await audit(
            tx,
            req,
            data.productId ? 'catalog.editor_updated' : 'catalog.editor_created',
            'Variant',
            variant.id,
          )
          return variant.id
        },
      )
      return {
        ...command,
        variant: await tx.variant.findUniqueOrThrow({
          where: { id: command.resourceId },
          include: { product: true },
        }),
      }
    })
    send(res, result)
  },
)
endpoint(
  catalogEditorRouter,
  {
    method: 'delete',
    path: '/categories/:id',
    tag: 'Catalog',
    summary: 'Delete an empty category; product and evidence references are protected',
    permission: 'catalog:manage',
    status: 204,
  },
  async (req, res) => {
    const id = idParam(req)
    await transaction(async (tx) => {
      if (await tx.category.count({ where: { parentId: id } }))
        throw new AppError(409, 'CATEGORY_HAS_CHILDREN', 'Remove empty subcategories first.')
      if (await tx.product.count({ where: { categoryId: id } }))
        throw new AppError(
          409,
          'CATEGORY_HAS_PRODUCTS',
          'Move the products to another group before deleting this one.',
        )
      await tx.category.delete({ where: { id } })
      await audit(tx, req, 'category.deleted', 'Category', id)
    })
    res.status(204).end()
  },
)
