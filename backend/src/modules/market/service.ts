import { randomUUID } from 'node:crypto'
import { db, transaction } from '../../lib/db.js'
import { AppError } from '../../lib/errors.js'
import { safeUrl } from '../../lib/common.js'
import { braveProvider, plain, type SearchProvider } from './provider.js'
export async function processResearch(researchId: string, provider?: SearchProvider) {
  const run = await db.researchRun.findUniqueOrThrow({
    where: { id: researchId },
    include: {
      user: {
        include: {
          roles: {
            include: { role: { include: { permissions: { include: { permission: true } } } } },
          },
        },
      },
    },
  })
  if (run.status === 'COMPLETED') return run
  if (
    run.user.status !== 'ACTIVE' ||
    !run.user.roles.some((r) =>
      r.role.permissions.some((p) => p.permission.code === 'market:manage'),
    )
  )
    throw new AppError(
      403,
      'RESEARCH_AUTHORIZATION_REVOKED',
      'The research owner no longer has permission to run research.',
    )
  await db.researchRun.update({
    where: { id: run.id },
    data: { status: 'RUNNING', errorCode: null },
  })
  const evidence = await (provider || braveProvider()).search(run.query, run.region)
  return transaction(async (tx) => {
    const current = await tx.researchRun.findUniqueOrThrow({ where: { id: run.id } })
    if (current.status === 'COMPLETED') return current
    const saved: { title: string; excerpt: string; url: string }[] = []
    for (const entry of evidence.slice(0, 10)) {
      let url: string
      try {
        url = safeUrl(entry.url)
      } catch {
        continue
      }
      if (saved.some((i) => i.url === url)) continue
      const title = plain(entry.title, 250) || new URL(url).hostname
      const excerpt = plain(entry.excerpt, 3000)
      const source = await tx.marketSource.upsert({
        where: { url },
        create: { url, name: title.slice(0, 150), kind: 'WEB_SEARCH' },
        update: {},
      })
      if (!source.active) continue
      await tx.researchEvidence.create({
        data: { researchId: run.id, sourceId: source.id, title, excerpt },
      })
      saved.push({ title, excerpt, url })
    }
    const summary = saved.length
      ? `Search discovery returned ${saved.length} retained sources. These are search-result snippets, not verified product specifications, prices, sales, or market share.\n\n${saved.map((i, index) => `[${index + 1}] ${i.title}\n${i.excerpt}\nSource: ${i.url}`).join('\n\n')}`
      : 'The configured search provider returned no retainable sources. No market facts were inferred.'
    const completed = await tx.researchRun.update({
      where: { id: run.id },
      data: { status: 'COMPLETED', completedAt: new Date(), summary, errorCode: null },
    })
    await tx.auditLog.create({
      data: {
        actorId: run.userId,
        action: 'research.completed',
        entityType: 'ResearchRun',
        entityId: run.id,
        requestId: `worker:${randomUUID()}`,
        metadata: { sourceCount: saved.length, provider: run.provider },
      },
    })
    return completed
  })
}
