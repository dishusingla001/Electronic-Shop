import { randomUUID } from 'node:crypto'
import type { AlertRule } from '@prisma/client'
import { config } from '../../config.js'
import { db, transaction, type Tx } from '../../lib/db.js'
async function candidates(tx: Tx, rule: AlertRule) {
  if (rule.type === 'LOW_STOCK') {
    const rows = await tx.$queryRaw<
      { variantId: string; name: string; available: bigint }[]
    >`SELECT v.id AS "variantId",p.name,COALESCE(SUM(CASE WHEN l.active THEN b."onHand"-b.reserved ELSE 0 END),0)::bigint AS available FROM "Variant" v JOIN "Product" p ON p.id=v."productId" JOIN "Category" c ON c.id=p."categoryId" LEFT JOIN "InventoryBalance" b ON b."variantId"=v.id LEFT JOIN "Location" l ON l.id=b."locationId" WHERE v.active=true AND p.active=true AND c.active=true AND (${rule.variantId}::uuid IS NULL OR v.id=${rule.variantId}::uuid) GROUP BY v.id,p.name HAVING COALESCE(SUM(CASE WHEN l.active THEN b."onHand"-b.reserved ELSE 0 END),0)<=${rule.threshold}`
    return rows.map((row) => ({
      entityKey: `stock:${row.variantId}`,
      title: `Low stock: ${row.name}`.slice(0, 200),
      message: `${row.available} available units are at or below the ${rule.threshold}-unit threshold.`,
    }))
  }
  if (rule.type === 'PRICE_BELOW' && rule.variantId && rule.currency && rule.region) {
    const variant = await tx.variant.findFirst({
      where: {
        id: rule.variantId,
        active: true,
        product: { active: true, category: { active: true } },
      },
    })
    if (!variant) return []
    const since = new Date(Date.now() - config.OBSERVATION_MAX_AGE_HOURS * 3600000)
    const rows = await tx.$queryRaw<
      { sourceId: string; priceMinor: bigint; evidenceUrl: string }[]
    >`SELECT DISTINCT ON (o."sourceId") o."sourceId",o."priceMinor",o."evidenceUrl" FROM "MarketObservation" o JOIN "MarketSource" s ON s.id=o."sourceId" WHERE o."variantId"=${rule.variantId}::uuid AND o.currency=${rule.currency} AND o.region=${rule.region} AND o.condition='NEW' AND o."priceMinor" IS NOT NULL AND o."observedAt">=${since} AND s.active=true ORDER BY o."sourceId",o."observedAt" DESC,o."collectedAt" DESC,o.id DESC`
    return rows
      .filter((r) => r.priceMinor < rule.threshold)
      .map((row) => ({
        entityKey: `price:${rule.variantId}:${row.sourceId}`,
        title: 'Observed price below your threshold',
        message: `A staff-matched new-condition offer is ${row.priceMinor} ${rule.currency} minor units, below ${rule.threshold}. Region: ${rule.region}. Review the source, shipping, warranty and observation time before acting.`,
      }))
  }
  return []
}
async function evaluateRule(id: string) {
  return transaction(async (tx) => {
    const rule = await tx.alertRule.findUnique({ where: { id } })
    if (!rule?.active) return { created: 0, resolved: 0 }
    const current = await candidates(tx, rule)
    const keys = new Set(current.map((i) => i.entityKey))
    const existing = await tx.alert.findMany({
      where: { ruleId: id, status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
      select: { id: true, entityKey: true },
    })
    let resolved = 0
    const stale = existing.filter((i) => !keys.has(i.entityKey)).map((i) => i.id)
    for (let offset = 0; offset < stale.length; offset += 500) {
      const result = await tx.alert.updateMany({
        where: { id: { in: stale.slice(offset, offset + 500) } },
        data: { status: 'RESOLVED' },
      })
      resolved += result.count
    }
    const active = new Set(existing.filter((i) => keys.has(i.entityKey)).map((i) => i.entityKey))
    const fresh = current.filter((i) => !active.has(i.entityKey))
    let created = 0
    for (let offset = 0; offset < fresh.length; offset += 500) {
      const result = await tx.alert.createMany({
        data: fresh
          .slice(offset, offset + 500)
          .map((i) => ({ ...i, userId: rule.userId, ruleId: rule.id, type: rule.type })),
        skipDuplicates: true,
      })
      created += result.count
    }
    if (created || resolved)
      await tx.auditLog.create({
        data: {
          action: 'alerts.evaluated',
          entityType: 'AlertRule',
          entityId: rule.id,
          requestId: `worker:${randomUUID()}`,
          metadata: { created, resolved },
        },
      })
    return { created, resolved }
  })
}
export async function evaluateAlerts() {
  let cursor: string | undefined
  let evaluated = 0,
    created = 0,
    resolved = 0
  for (;;) {
    const rules = await db.alertRule.findMany({
      where: {
        active: true,
        user: {
          status: 'ACTIVE',
          roles: {
            some: { role: { permissions: { some: { permission: { code: 'alerts:manage' } } } } },
          },
        },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 100,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    })
    for (const rule of rules) {
      const result = await evaluateRule(rule.id)
      created += result.created
      resolved += result.resolved
      evaluated++
    }
    if (rules.length < 100) break
    cursor = rules.at(-1)!.id
  }
  return { evaluated, created, resolved }
}
