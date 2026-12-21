import { Router } from 'express'
import { z } from 'zod'
import { db, transaction } from '../../lib/db.js'
import { audit, send, text, uuid } from '../../lib/common.js'
import { endpoint } from '../../lib/api.js'
import { AppError } from '../../lib/errors.js'
import { publicProductSelect, publicProduct } from '../catalog/routes.js'
import { explain, configuredLlm } from './llm.js'
import { config } from '../../config.js'
export const recommendationsRouter = Router()
const query = z
  .object({
    categoryId: uuid.optional(),
    productId: uuid.optional(),
    limit: z.coerce.number().int().min(1).max(20).default(8),
  })
  .strict()
endpoint(
  recommendationsRouter,
  {
    method: 'get',
    path: '/recommendations',
    tag: 'Recommendations',
    summary: 'Recommend in-stock catalog products using explainable database rules',
    query,
  },
  async (req, res) => {
    const q = query.parse(req.query)
    const anchor = q.productId
      ? await db.product.findFirst({
          where: { id: q.productId, active: true },
          select: { categoryId: true },
        })
      : null
    if (q.productId && !anchor)
      throw new AppError(404, 'NOT_FOUND', 'The reference product was not found.')
    const products = await db.product.findMany({
      where: {
        active: true,
        category: { active: true },
        ...(q.categoryId || anchor ? { categoryId: q.categoryId || anchor!.categoryId } : {}),
        ...(q.productId ? { id: { not: q.productId } } : {}),
        variants: { some: { active: true } },
      },
      select: publicProductSelect,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      take: 100,
    })
    const ranked = products
      .map(publicProduct)
      .map((p) => ({ ...p, variants: p.variants.filter((v) => v.available > 0) }))
      .filter((p) => p.variants.length > 0)
      .sort(
        (a, b) =>
          Math.max(...b.variants.map((v) => v.available)) -
          Math.max(...a.variants.map((v) => v.available)),
      )
      .slice(0, q.limit)
    send(res, {
      source: 'DATABASE',
      method: 'RULE_BASED',
      ruleVersion: 'availability-and-category-v1',
      personalized: false,
      items: ranked.map((product) => ({
        product,
        reason: anchor
          ? 'In stock in the same category as the selected product.'
          : 'In stock in the current catalog.',
      })),
      limitations: [
        'Rules do not verify accessory compatibility.',
        'Ranking is not a trained conversion or demand prediction.',
      ],
    })
  },
)
endpoint(
  recommendationsRouter,
  {
    method: 'get',
    path: '/admin/recommendations',
    tag: 'Recommendations',
    summary: 'Find low-stock merchandising opportunities from actual balances',
    permission: 'recommendations:read',
  },
  async (_req, res) => {
    const balances = await db.$queryRaw<
      { variantId: string; sku: string; name: string; available: bigint }[]
    >`SELECT v.id AS "variantId",v.sku,p.name,COALESCE(SUM(b."onHand"-b.reserved),0)::bigint AS available FROM "Variant" v JOIN "Product" p ON p.id=v."productId" LEFT JOIN "InventoryBalance" b ON b."variantId"=v.id LEFT JOIN "Location" l ON l.id=b."locationId" WHERE v.active=true AND p.active=true AND (l.active=true OR l.id IS NULL) GROUP BY v.id,v.sku,p.name HAVING COALESCE(SUM(b."onHand"-b.reserved),0)<=15 ORDER BY available ASC,v.sku LIMIT 50`
    send(res, {
      source: 'DATABASE',
      method: 'RULE_BASED',
      ruleVersion: 'low-stock-v1',
      items: balances.map((i) => ({
        ...i,
        action: 'REVIEW_REORDER',
        reason:
          'Available units are at or below the configured 15-unit review threshold. No purchase order was created.',
      })),
    })
  },
)
endpoint(
  recommendationsRouter,
  {
    method: 'post',
    path: '/recommendations/explain',
    tag: 'Recommendations',
    summary: 'Request an optional model explanation for a bounded public catalog shortlist',
    permission: 'recommendations:read',
    body: z
      .object({
        goal: text(500),
        variantIds: z
          .array(uuid)
          .min(1)
          .max(10)
          .refine((v) => new Set(v).size === v.length),
      })
      .strict(),
  },
  async (req, res) => {
    const variants = await db.variant.findMany({
      where: {
        id: { in: req.body.variantIds },
        active: true,
        product: { active: true, category: { active: true } },
      },
      select: {
        id: true,
        name: true,
        priceMinor: true,
        currency: true,
        product: { select: { name: true } },
        inventory: {
          where: { location: { active: true, isDefault: true } },
          select: { onHand: true, reserved: true },
        },
      },
    })
    if (variants.length !== req.body.variantIds.length)
      throw new AppError(
        422,
        'INVALID_CANDIDATES',
        'All shortlisted variants must be available catalog entries.',
      )
    const candidates = variants.map((v) => ({
      id: v.id,
      name: v.product.name,
      variantName: v.name,
      priceMinor: v.priceMinor.toString(),
      currency: v.currency,
      available: v.inventory.reduce((s, i) => s + i.onHand - i.reserved, 0),
    }))
    const provider = configuredLlm()
    await transaction(async (tx) => {
      const count = await tx.auditLog.count({
        where: {
          action: 'recommendations.explanation_requested',
          createdAt: { gte: new Date(Date.now() - 86400000) },
        },
      })
      if (count >= config.LLM_DAILY_CALL_LIMIT)
        throw new AppError(
          429,
          'LLM_BUDGET_EXCEEDED',
          'The configured rolling 24-hour LLM call limit has been reached.',
        )
      await audit(
        tx,
        req,
        'recommendations.explanation_requested',
        'RecommendationRequest',
        req.requestId,
        { variantIds: req.body.variantIds },
      )
    })
    const result = await explain(req.body.goal, candidates, provider)
    await transaction((tx) =>
      audit(tx, req, 'recommendations.explained', 'RecommendationRequest', req.requestId, {
        variantIds: req.body.variantIds,
        method: result.method,
      }),
    )
    send(res, result)
  },
)
