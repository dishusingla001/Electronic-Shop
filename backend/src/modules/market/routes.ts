import { Router } from 'express'
import { LaunchStatus, Prisma, ResearchKind, ResearchStatus, SourceKind } from '@prisma/client'
import { z } from 'zod'
import { config } from '../../config.js'
import { db, transaction } from '../../lib/db.js'
import {
  actor,
  amount,
  audit,
  idempotent,
  idParam,
  key,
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
export const marketRouter = Router()
const evidenceUrl = z.string().url().max(2000).transform(safeUrl)
const observedAt = z
  .string()
  .datetime({ offset: true })
  .refine(
    (v) => new Date(v).getTime() <= Date.now() + 300000,
    'Observation time cannot be in the future.',
  )
const sourceInput = z
  .object({ name: text(150), url: evidenceUrl, kind: z.nativeEnum(SourceKind) })
  .strict()
const observationInput = z
  .object({
    sourceId: uuid,
    variantId: uuid.optional(),
    title: text(250),
    priceMinor: amount.optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    region: text(60),
    condition: z.enum(['NEW', 'USED', 'REFURBISHED', 'UNKNOWN']),
    warranty: text(200).optional(),
    evidenceUrl,
    observedAt,
  })
  .strict()
  .refine(
    (v) => (v.priceMinor === undefined) === (v.currency === undefined),
    'Price and currency must be provided together.',
  )
async function checkSource(tx: Prisma.TransactionClient, sourceId: string, url: string) {
  const source = await tx.marketSource.findUnique({ where: { id: sourceId } })
  if (!source?.active) throw new AppError(409, 'SOURCE_UNAVAILABLE', 'Choose an active source.')
  if (new URL(source.url).origin !== new URL(url).origin)
    throw new AppError(
      422,
      'SOURCE_ORIGIN_MISMATCH',
      'The evidence URL must belong to the recorded source origin.',
    )
  return source
}
endpoint(
  marketRouter,
  {
    method: 'get',
    path: '/market/overview',
    tag: 'Market Intelligence',
    summary: 'Summarize actual retained research and evidence',
    permission: 'market:read',
  },
  async (_req, res) => {
    const since = new Date(Date.now() - config.OBSERVATION_MAX_AGE_HOURS * 3600000)
    const [sources, observations, reports, pendingResearch, launches, upcoming] =
      await db.$transaction([
        db.marketSource.count({ where: { active: true } }),
        db.marketObservation.count({
          where: { observedAt: { gte: since }, source: { active: true } },
        }),
        db.researchRun.count({ where: { status: 'COMPLETED' } }),
        db.researchRun.count({ where: { status: { in: ['PENDING', 'RUNNING'] } } }),
        db.marketLaunch.count({ where: { status: 'RELEASED', source: { active: true } } }),
        db.marketLaunch.count({
          where: { status: { in: ['UPCOMING', 'ANNOUNCED'] }, source: { active: true } },
        }),
      ])
    send(res, {
      source: 'DATABASE',
      sources,
      recentObservations: observations,
      reports,
      pendingResearch,
      releasedLaunches: launches,
      upcomingProducts: upcoming,
      observationFreshnessHours: config.OBSERVATION_MAX_AGE_HOURS,
      webSearchConfigured: !!config.BRAVE_SEARCH_API_KEY,
    })
  },
)
endpoint(
  marketRouter,
  {
    method: 'get',
    path: '/market/sources',
    tag: 'Market Sources',
    summary: 'List retained source origins and provenance',
    permission: 'market:read',
    query: pageQuery,
  },
  async (req, res) => {
    const q = pageQuery.parse(req.query)
    const where: Prisma.MarketSourceWhereInput = q.q
      ? { name: { contains: q.q, mode: 'insensitive' } }
      : {}
    const [data, total] = await db.$transaction([
      db.marketSource.findMany({
        where,
        ...pagination(q),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.marketSource.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  marketRouter,
  {
    method: 'post',
    path: '/market/sources',
    tag: 'Market Sources',
    summary: 'Register a source without fetching its arbitrary URL',
    permission: 'market:manage',
    body: sourceInput,
    status: 201,
  },
  async (req, res) =>
    send(
      res,
      await transaction(async (tx) => {
        const source = await tx.marketSource.create({ data: req.body })
        await audit(tx, req, 'market.source_created', 'MarketSource', source.id)
        return source
      }),
      201,
    ),
)
endpoint(
  marketRouter,
  {
    method: 'patch',
    path: '/market/sources/:id',
    tag: 'Market Sources',
    summary: 'Update or disable a source while retaining its original URL',
    permission: 'market:manage',
    body: z
      .object({ name: text(150).optional(), active: z.boolean().optional() })
      .strict()
      .refine((v) => Object.keys(v).length > 0),
  },
  async (req, res) => {
    const id = idParam(req)
    send(
      res,
      await transaction(async (tx) => {
        const source = await tx.marketSource.update({ where: { id }, data: req.body })
        await audit(tx, req, 'market.source_updated', 'MarketSource', id)
        return source
      }),
    )
  },
)
const observationQuery = pageQuery
  .extend({ sourceId: uuid.optional(), variantId: uuid.optional(), region: text(60).optional() })
  .strict()
endpoint(
  marketRouter,
  {
    method: 'get',
    path: '/market/observations',
    tag: 'Market Sources',
    summary: 'List append-only observed offers with source and collection timestamps',
    permission: 'market:read',
    query: observationQuery,
  },
  async (req, res) => {
    const q = observationQuery.parse(req.query)
    const where: Prisma.MarketObservationWhereInput = {
      ...(q.sourceId ? { sourceId: q.sourceId } : {}),
      ...(q.variantId ? { variantId: q.variantId } : {}),
      ...(q.region ? { region: q.region } : {}),
    }
    const [data, total] = await db.$transaction([
      db.marketObservation.findMany({
        where,
        ...pagination(q),
        include: { source: true },
        orderBy: [{ observedAt: 'desc' }, { id: 'desc' }],
      }),
      db.marketObservation.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  marketRouter,
  {
    method: 'post',
    path: '/market/observations',
    tag: 'Market Sources',
    summary: 'Import an observation with explicit manual provenance and staff-assigned SKU match',
    permission: 'market:manage',
    body: observationInput,
    status: 201,
  },
  async (req, res) => {
    const input = req.body as z.infer<typeof observationInput>
    send(
      res,
      await transaction(async (tx) => {
        await checkSource(tx, input.sourceId, input.evidenceUrl)
        if (input.variantId) await tx.variant.findUniqueOrThrow({ where: { id: input.variantId } })
        const observation = await tx.marketObservation.create({
          data: {
            ...input,
            observedAt: new Date(input.observedAt),
            priceMinor: input.priceMinor !== undefined ? BigInt(input.priceMinor) : undefined,
            provenance: 'MANUAL_IMPORT',
          },
        })
        await audit(tx, req, 'market.observation_imported', 'MarketObservation', observation.id, {
          matchMethod: input.variantId ? 'STAFF_ASSIGNED' : 'UNMATCHED',
        })
        return observation
      }),
      201,
    )
  },
)
const researchInput = z
  .object({
    query: text(500).refine(
      (v) => v.split(/\s+/).length <= 75,
      'Search queries may contain up to 75 words.',
    ),
    region: z.enum(['IN', 'US', 'GB', 'ALL']).default('IN'),
    kind: z.nativeEnum(ResearchKind).default('GENERAL'),
  })
  .strict()
endpoint(
  marketRouter,
  {
    method: 'post',
    path: '/market/research',
    tag: 'Market Research',
    summary: 'Queue configured web research; Idempotency-Key required',
    permission: 'market:manage',
    body: researchInput,
    status: 202,
  },
  async (req, res) => {
    if (!config.BRAVE_SEARCH_API_KEY)
      throw new AppError(
        503,
        'SEARCH_NOT_CONFIGURED',
        'Configure BRAVE_SEARCH_API_KEY to run web-powered research.',
      )
    const commandKey = key(req)
    const result = await transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${actor(req).id}::uuid FOR UPDATE`
      const command = await idempotent(
        tx,
        `research:${actor(req).id}`,
        commandKey,
        req.body,
        async () => {
          const since = new Date(Date.now() - 86400000)
          const count = await tx.researchRun.count({ where: { createdAt: { gte: since } } })
          if (count >= config.MARKET_DAILY_RUN_LIMIT)
            throw new AppError(
              429,
              'RESEARCH_BUDGET_EXCEEDED',
              'The configured rolling 24-hour research limit has been reached.',
            )
          const run = await tx.researchRun.create({
            data: { ...req.body, userId: actor(req).id, provider: 'BRAVE' },
          })
          await tx.job.create({
            data: { kind: 'MARKET_RESEARCH', resourceId: run.id, payload: { researchId: run.id } },
          })
          await audit(tx, req, 'research.requested', 'ResearchRun', run.id, {
            provider: 'BRAVE',
            kind: run.kind,
          })
          return run.id
        },
      )
      return {
        ...command,
        research: await tx.researchRun.findUnique({ where: { id: command.resourceId } }),
      }
    })
    send(res, result, result.replayed ? 200 : 202)
  },
)
const researchQuery = pageQuery
  .extend({
    status: z.nativeEnum(ResearchStatus).optional(),
    kind: z.nativeEnum(ResearchKind).optional(),
  })
  .strict()
endpoint(
  marketRouter,
  {
    method: 'get',
    path: '/market/research',
    tag: 'Market Research',
    summary: 'List research runs and their actual processing state',
    permission: 'market:read',
    query: researchQuery,
  },
  async (req, res) => {
    const q = researchQuery.parse(req.query)
    const where: Prisma.ResearchRunWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
    }
    const [data, total] = await db.$transaction([
      db.researchRun.findMany({
        where,
        ...pagination(q),
        include: { _count: { select: { evidence: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.researchRun.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  marketRouter,
  {
    method: 'get',
    path: '/market/research/:id',
    tag: 'Market Research',
    summary: 'Read a research report with retained citations and retrieval times',
    permission: 'market:read',
  },
  async (req, res) => {
    const run = await db.researchRun.findUnique({
      where: { id: idParam(req) },
      include: { evidence: { include: { source: true }, orderBy: { retrievedAt: 'asc' } } },
    })
    if (!run) throw new AppError(404, 'NOT_FOUND', 'The research run was not found.')
    send(res, {
      ...run,
      evidenceVerification: 'SEARCH_RESULT_SNIPPETS_ONLY',
      limitations: [
        'Search snippets are not independently verified manufacturer specifications or competitor prices.',
        'No sales volume, market share, or demand index is inferred from search results.',
      ],
    })
  },
)
endpoint(
  marketRouter,
  {
    method: 'get',
    path: '/market/reports',
    tag: 'Market Research',
    summary: 'List completed source-backed research reports',
    permission: 'market:read',
    query: pageQuery,
  },
  async (req, res) => {
    const q = pageQuery.parse(req.query)
    const where: Prisma.ResearchRunWhereInput = {
      status: 'COMPLETED',
      ...(q.q ? { query: { contains: q.q, mode: 'insensitive' } } : {}),
    }
    const [data, total] = await db.$transaction([
      db.researchRun.findMany({
        where,
        ...pagination(q),
        include: { _count: { select: { evidence: true } } },
        orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
      }),
      db.researchRun.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  marketRouter,
  {
    method: 'get',
    path: '/market/research/:id/report',
    tag: 'Market Research',
    summary: 'Download a plain-text report with citations and provenance',
    permission: 'market:read',
  },
  async (req, res) => {
    const run = await db.researchRun.findUniqueOrThrow({
      where: { id: idParam(req) },
      include: { evidence: { include: { source: true } } },
    })
    if (run.status !== 'COMPLETED')
      throw new AppError(409, 'REPORT_NOT_READY', 'The report is not complete.')
    res
      .type('text/plain')
      .attachment(`brandmart-research-${run.id}.txt`)
      .send(
        `BrandMart research report\nQuery: ${run.query}\nRegion: ${run.region}\nProvider: ${run.provider}\nCompleted: ${run.completedAt?.toISOString()}\n\n${run.summary}\n\nEvidence:\n${run.evidence.map((e, i) => `[${i + 1}] ${e.title}\n${e.source.url}\nRetrieved: ${e.retrievedAt.toISOString()}`).join('\n\n')}\n\nThese are search-result snippets, not independently verified market facts.`,
      )
  },
)
const launchInput = z
  .object({
    sourceId: uuid,
    categoryId: uuid.optional(),
    name: text(150),
    brandName: text(100),
    model: text(100),
    region: text(60),
    status: z.nativeEnum(LaunchStatus).default('UNCONFIRMED'),
    announcedAt: observedAt.optional(),
    releaseDate: z.string().datetime({ offset: true }).optional(),
    evidenceUrl,
  })
  .strict()
const launchQuery = pageQuery
  .extend({
    status: z.nativeEnum(LaunchStatus).optional(),
    region: text(60).optional(),
    categoryId: uuid.optional(),
  })
  .strict()
endpoint(
  marketRouter,
  {
    method: 'get',
    path: '/market/launches',
    tag: 'Market Launches',
    summary: 'Read source-backed launch records; filter upcoming/released status',
    permission: 'market:read',
    query: launchQuery,
  },
  async (req, res) => {
    const q = launchQuery.parse(req.query)
    const where: Prisma.MarketLaunchWhereInput = {
      source: { active: true },
      ...(q.status ? { status: q.status } : {}),
      ...(q.region ? { region: q.region } : {}),
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.q ? { name: { contains: q.q, mode: 'insensitive' } } : {}),
    }
    const [data, total] = await db.$transaction([
      db.marketLaunch.findMany({
        where,
        ...pagination(q),
        include: { source: true, category: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      db.marketLaunch.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
endpoint(
  marketRouter,
  {
    method: 'post',
    path: '/market/launches',
    tag: 'Market Launches',
    summary: 'Import a sourced launch record without claiming automated verification',
    permission: 'market:manage',
    body: launchInput,
    status: 201,
  },
  async (req, res) => {
    const input = req.body as z.infer<typeof launchInput>
    send(
      res,
      await transaction(async (tx) => {
        await checkSource(tx, input.sourceId, input.evidenceUrl)
        const launch = await tx.marketLaunch.create({
          data: {
            ...input,
            announcedAt: input.announcedAt ? new Date(input.announcedAt) : undefined,
            releaseDate: input.releaseDate ? new Date(input.releaseDate) : undefined,
            provenance: 'MANUAL_IMPORT',
          },
        })
        await audit(tx, req, 'market.launch_imported', 'MarketLaunch', launch.id, {
          status: launch.status,
        })
        return launch
      }),
      201,
    )
  },
)
const trendInput = z
  .object({
    sourceId: uuid,
    categoryId: uuid.optional(),
    term: text(150),
    region: text(60),
    normalizationKey: text(100),
    indexValue: z.number().min(0).max(100),
    periodStart: z.string().datetime({ offset: true }),
    periodEnd: z.string().datetime({ offset: true }),
    observedAt,
    evidenceUrl,
  })
  .strict()
  .refine(
    (v) => new Date(v.periodStart) < new Date(v.periodEnd),
    'The observation window must be increasing.',
  )
endpoint(
  marketRouter,
  {
    method: 'post',
    path: '/market/trends',
    tag: 'Demand Trends',
    summary: 'Import a sourced normalized index with explicit series-comparability key',
    permission: 'market:manage',
    body: trendInput,
    status: 201,
  },
  async (req, res) => {
    const input = req.body as z.infer<typeof trendInput>
    send(
      res,
      await transaction(async (tx) => {
        await checkSource(tx, input.sourceId, input.evidenceUrl)
        const signal = await tx.demandSignal.create({
          data: {
            ...input,
            indexValue: new Prisma.Decimal(input.indexValue),
            periodStart: new Date(input.periodStart),
            periodEnd: new Date(input.periodEnd),
            observedAt: new Date(input.observedAt),
            provenance: 'MANUAL_IMPORT',
          },
        })
        await audit(tx, req, 'market.trend_imported', 'DemandSignal', signal.id)
        return signal
      }),
      201,
    )
  },
)
const trendQuery = pageQuery
  .extend({
    sourceId: uuid.optional(),
    term: text(150).optional(),
    region: text(60).optional(),
    normalizationKey: text(100).optional(),
  })
  .strict()
endpoint(
  marketRouter,
  {
    method: 'get',
    path: '/market/trends',
    tag: 'Demand Trends',
    summary: 'Read sourced index points; compare only matching normalization keys',
    permission: 'market:read',
    query: trendQuery,
  },
  async (req, res) => {
    const q = trendQuery.parse(req.query)
    const where: Prisma.DemandSignalWhereInput = {
      source: { active: true },
      ...(q.sourceId ? { sourceId: q.sourceId } : {}),
      ...(q.term ? { term: q.term } : {}),
      ...(q.region ? { region: q.region } : {}),
      ...(q.normalizationKey ? { normalizationKey: q.normalizationKey } : {}),
    }
    const [data, total] = await db.$transaction([
      db.demandSignal.findMany({
        where,
        ...pagination(q),
        include: { source: true },
        orderBy: [{ periodStart: 'asc' }, { id: 'asc' }],
      }),
      db.demandSignal.count({ where }),
    ])
    paged(res, data, total, q)
  },
)
const competitorQuery = pageQuery
  .extend({
    region: text(60).default('IN'),
    currency: z.literal(config.STORE_CURRENCY).default(config.STORE_CURRENCY),
  })
  .strict()
endpoint(
  marketRouter,
  {
    method: 'get',
    path: '/market/competitors',
    tag: 'Competitor Analysis',
    summary: 'Compare fresh staff-matched new-condition offers in one region/currency',
    permission: 'market:read',
    query: competitorQuery,
  },
  async (req, res) => {
    const q = competitorQuery.parse(req.query)
    const rows = await db.marketObservation.findMany({
      where: {
        source: { active: true },
        variantId: { not: null },
        priceMinor: { not: null },
        currency: q.currency,
        region: q.region,
        condition: 'NEW',
        observedAt: { gte: new Date(Date.now() - config.OBSERVATION_MAX_AGE_HOURS * 3600000) },
        variant: {
          active: true,
          product: {
            active: true,
            ...(q.q ? { name: { contains: q.q, mode: 'insensitive' } } : {}),
          },
        },
      },
      include: {
        source: true,
        variant: { include: { product: { select: { id: true, name: true } } } },
      },
      orderBy: [{ observedAt: 'desc' }, { collectedAt: 'desc' }, { id: 'desc' }],
      take: 500,
    })
    const latest = new Map<string, (typeof rows)[number]>()
    for (const row of rows) {
      const k = `${row.variantId}:${row.sourceId}`
      if (!latest.has(k)) latest.set(k, row)
    }
    const groups = new Map<
      string,
      {
        variantId: string
        name: string
        sku: string
        brandmartPriceMinor: bigint
        observations: unknown[]
        lowestObservedMinor: bigint
        gapBps: bigint | null
      }
    >()
    for (const row of latest.values()) {
      if (!row.variant || row.priceMinor === null) continue
      const v = row.variant
      const group = groups.get(v.id) || {
        variantId: v.id,
        name: v.product.name,
        sku: v.sku,
        brandmartPriceMinor: v.priceMinor,
        observations: [],
        lowestObservedMinor: row.priceMinor,
        gapBps: null,
      }
      group.lowestObservedMinor =
        group.lowestObservedMinor < row.priceMinor ? group.lowestObservedMinor : row.priceMinor
      group.observations.push({
        id: row.id,
        source: row.source,
        priceMinor: row.priceMinor,
        observedAt: row.observedAt,
        collectedAt: row.collectedAt,
        evidenceUrl: row.evidenceUrl,
        warranty: row.warranty,
        matchMethod: 'STAFF_ASSIGNED',
        provenance: row.provenance,
      })
      group.gapBps =
        group.lowestObservedMinor > 0n
          ? ((group.brandmartPriceMinor - group.lowestObservedMinor) * 10000n) /
            group.lowestObservedMinor
          : null
      groups.set(v.id, group)
    }
    const items = [...groups.values()]
    res.json({
      data: items.slice((q.page - 1) * q.limit, q.page * q.limit),
      meta: {
        page: q.page,
        limit: q.limit,
        total: items.length,
        pages: Math.ceil(items.length / q.limit),
        currency: q.currency,
        region: q.region,
        maximumObservationsScanned: 500,
        coverageTruncated: rows.length === 500,
        shippingAndWarrantyNotNormalized: true,
      },
    })
  },
)
