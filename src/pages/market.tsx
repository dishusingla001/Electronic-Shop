import { useState } from 'react'
import { NavLink, useParams } from 'react-router-dom'
import { api, command, send } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { useStore } from '@/lib/store'
import { useResource } from '@/hooks/use-resource'
import { minorMoney } from '@/lib/types'
import { downloadFile } from '@/lib/utils'
import { AdminHeading, Panel } from '@/components/admin'
import { ActionButton, Field, LiveForm, Pagination, RemoteState } from '@/components/remote'
import { EmptyState } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
interface Source {
  id: string
  name: string
  url: string
  kind: string
  active: boolean
}
interface MarketRow {
  id: string
  name?: string
  query?: string
  status?: string
  brandName?: string
  model?: string
  region?: string
  term?: string
  indexValue?: string
  normalizationKey?: string
  periodStart?: string
  priceMinor?: string
  lowestObservedMinor?: string
  brandmartPriceMinor?: string
  sku?: string
  summary?: string
  source?: Source
  evidenceUrl?: string
  observedAt?: string
  provenance?: string
  observations?: { id: string; evidenceUrl: string; priceMinor: string; source: Source }[]
}
interface Report {
  id: string
  query: string
  summary: string
  status: string
  evidence: {
    id: string
    title: string
    url?: string
    snippet?: string
    retrievedAt: string
    source: Source
  }[]
}
const sections = [
  ['Overview', ''],
  ['Latest Launches', 'launches'],
  ['Upcoming Products', 'upcoming'],
  ['Demand Trends', 'trends'],
  ['Competitor Analysis', 'competitors'],
  ['AI Insights', 'insights'],
  ['Reports', 'reports'],
]
export function MarketIntelligence() {
  const { section = '' } = useParams()
  const { can } = useAuth()
  const [page, setPage] = useState(1)
  const [region, setRegion] = useState('IN')
  const [query, setQuery] = useState('')
  const [research, setResearch] = useState(false)
  const [reportId, setReportId] = useState('')
  const overview = useResource<{
    sources: number
    recentObservations: number
    reports: number
    pendingResearch: number
    webSearchConfigured: boolean
  }>('/market/overview')
  const sources = useResource<Source[]>('/market/sources?limit=100')
  const path =
    section === 'launches'
      ? `/market/launches?status=RELEASED&region=${region}`
      : section === 'upcoming'
        ? `/market/launches?status=UPCOMING&region=${region}`
        : section === 'trends'
          ? `/market/trends?region=${region}`
          : section === 'competitors'
            ? `/market/competitors?region=${region}`
            : section === 'reports'
              ? `/market/reports?q=${encodeURIComponent(query)}`
              : '/market/research'
  const rows = useResource<MarketRow[]>(
    section !== 'insights' ? `${path}${path.includes('?') ? '&' : '?'}limit=20&page=${page}` : null,
  )
  const report = useResource<Report>(reportId ? `/market/research/${reportId}` : null)
  const title = sections.find(([, slug]) => slug === section)?.[0]
  if (!title)
    return (
      <>
        <AdminHeading
          title="Market view not found."
          description="Choose a section from Market Intelligence."
        />
        <NavLink to="/admin/market">Back to overview</NavLink>
      </>
    )
  return (
    <>
      <AdminHeading
        title={`Market Intelligence · ${title}`}
        description="Database records and retained source evidence. Missing providers never produce simulated results."
        actions={
          can('market:manage') && <Button onClick={() => setResearch(true)}>New research</Button>
        }
      />
      <nav className="flex flex-wrap gap-2 mb-6" aria-label="Market sections">
        {sections.map(([label, slug]) => (
          <NavLink
            className={({ isActive }) => `select ${isActive ? 'bg-muted font-bold' : ''}`}
            key={slug}
            end
            to={`/admin/market${slug ? `/${slug}` : ''}`}
            onClick={() => setPage(1)}
          >
            {label}
          </NavLink>
        ))}
      </nav>
      {!section && (
        <RemoteState {...overview}>
          <div className="metric-grid">
            {[
              ['Sources', overview.data?.sources],
              ['Recent observations', overview.data?.recentObservations],
              ['Reports', overview.data?.reports],
              ['Pending research', overview.data?.pendingResearch],
            ].map(([label, value]) => (
              <div className="metric-card" key={String(label)}>
                <p>{label}</p>
                <strong>{value || 0}</strong>
                <small>Database</small>
              </div>
            ))}
          </div>
          <p className="source-note mb-5">
            Web search:{' '}
            {overview.data?.webSearchConfigured
              ? 'Configured'
              : 'Not configured. Add BRAVE_SEARCH_API_KEY to enable web research.'}{' '}
            Search snippets are not verified specifications, competitor prices or sales forecasts.
          </p>
        </RemoteState>
      )}
      {section === 'insights' ? (
        <RecommendationsAdmin embedded />
      ) : (
        <Panel
          title={!section ? 'Research activity' : title}
          action={
            <Button variant="outline" size="sm" onClick={rows.reload}>
              Refresh
            </Button>
          }
        >
          {['launches', 'upcoming', 'trends', 'competitors'].includes(section) && (
            <label className="field mb-5">
              <span>Region</span>
              <select
                className="select"
                value={region}
                onChange={(e) => {
                  setRegion(e.target.value)
                  setPage(1)
                }}
              >
                <option>IN</option>
                <option>US</option>
                <option>GB</option>
              </select>
            </label>
          )}
          {section === 'reports' && (
            <Field
              label="Search reports"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setPage(1)
              }}
            />
          )}
          <RemoteState {...rows}>
            {rows.data?.length ? (
              rows.data.map((r) => (
                <article key={r.id || r.sku} className="border-b border-border py-5">
                  <h3 className="font-bold">{r.name || r.query || r.term || r.sku}</h3>
                  <p className="text-xs mt-2">
                    {[r.brandName, r.model, r.status, r.region].filter(Boolean).join(' · ')}
                  </p>
                  {r.indexValue !== undefined && (
                    <p className="text-sm mt-3">
                      Index {r.indexValue} · Series {r.normalizationKey} ·{' '}
                      {r.periodStart?.slice(0, 10)}
                    </p>
                  )}
                  {r.lowestObservedMinor && (
                    <p className="text-sm mt-3">
                      BrandMart {minorMoney(r.brandmartPriceMinor || '0')} · Lowest observed{' '}
                      {minorMoney(r.lowestObservedMinor)}
                    </p>
                  )}
                  {r.source && (
                    <p className="text-xs mt-2">
                      Source: {r.source.name} · {r.provenance}
                    </p>
                  )}
                  {r.evidenceUrl && (
                    <a
                      className="text-link mt-3"
                      href={r.evidenceUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      View source evidence ↗
                    </a>
                  )}
                  {r.observations?.map((o) => (
                    <p key={o.id} className="text-xs mt-3">
                      <a href={o.evidenceUrl} target="_blank" rel="noreferrer">
                        {o.source.name}: {minorMoney(o.priceMinor)} ↗
                      </a>
                    </p>
                  ))}
                  {r.query && (
                    <div className="flex gap-3 mt-4">
                      <Button size="sm" variant="outline" onClick={() => setReportId(r.id)}>
                        View research
                      </Button>
                      {r.status === 'COMPLETED' && (
                        <ActionButton
                          size="sm"
                          action={async () => {
                            const result = await api<string>(`/market/research/${r.id}/report`)
                            downloadFile(
                              `brandmart-research-${r.id}.txt`,
                              result.data,
                              'text/plain',
                            )
                          }}
                        >
                          Download report
                        </ActionButton>
                      )}
                    </div>
                  )}
                </article>
              ))
            ) : (
              <EmptyState
                title="No retained records yet."
                description="Add sourced observations or run configured research to populate this view."
              />
            )}
            <Pagination page={page} pages={rows.meta?.pages || 0} onChange={setPage} />
          </RemoteState>
          {section === 'competitors' && (
            <p className="text-xs text-muted-foreground mt-5">
              Only fresh, staff-matched observations of new goods are compared. Shipping and
              warranty are not normalized. The server scans at most 500 recent observations.
            </p>
          )}
        </Panel>
      )}
      {!section && (
        <Panel title="Source directory" className="mt-6">
          <RemoteState {...sources}>
            {sources.data?.map((s) => (
              <div key={s.id} className="py-3 border-b border-border text-sm">
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.name} ↗
                </a>
                <p className="text-xs">
                  {s.kind} · {s.active ? 'Active' : 'Inactive'}
                </p>
                {can('market:manage') && (
                  <ActionButton
                    variant="ghost"
                    size="sm"
                    action={async () => {
                      await send(`/market/sources/${s.id}`, 'PATCH', { active: !s.active })
                      sources.reload()
                    }}
                  >
                    {s.active ? 'Deactivate' : 'Activate'} source
                  </ActionButton>
                )}
              </div>
            ))}
          </RemoteState>
          {can('market:manage') && (
            <div className="mt-6">
              <LiveForm
                label="Add source"
                submit={async (data) => {
                  await send('/market/sources', 'POST', Object.fromEntries(data))
                  sources.reload()
                  overview.reload()
                }}
              >
                <Field label="Source name" name="name" required maxLength={150} />
                <Field label="Source HTTPS URL" name="url" type="url" required />
                <label className="field">
                  <span>Source type</span>
                  <select className="select" name="kind">
                    {['RETAILER', 'MANUFACTURER', 'NEWS', 'WEB_SEARCH', 'MANUAL_FEED'].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
              </LiveForm>
            </div>
          )}
        </Panel>
      )}
      <Dialog open={research} onOpenChange={setResearch}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">New market research</DialogTitle>
          <DialogDescription className="text-xs mt-2 mb-5">
            Queues a real provider request. Web research requires configured provider credentials
            and a running worker.
          </DialogDescription>
          <LiveForm
            label="Queue research"
            submit={async (data) => {
              await command('/market/research', Object.fromEntries(data))
              setResearch(false)
              rows.reload()
              overview.reload()
            }}
          >
            <Field label="Research query" name="query" required maxLength={500} />
            <label className="field">
              <span>Region</span>
              <select className="select" name="region">
                <option>IN</option>
                <option>US</option>
                <option>GB</option>
                <option>ALL</option>
              </select>
            </label>
            <label className="field">
              <span>Research kind</span>
              <select className="select" name="kind">
                {['GENERAL', 'LATEST_LAUNCHES', 'UPCOMING_PRODUCTS', 'COMPETITOR_RESEARCH'].map(
                  (v) => (
                    <option key={v}>{v}</option>
                  ),
                )}
              </select>
            </label>
          </LiveForm>
        </DialogContent>
      </Dialog>
      <Dialog open={!!reportId} onOpenChange={(open) => !open && setReportId('')}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">Research details</DialogTitle>
          <DialogDescription className="text-xs mt-2 mb-5">
            Retained evidence, processing status and provenance.
          </DialogDescription>
          <RemoteState {...report}>
            <h3>{report.data?.query}</h3>
            <p className="text-xs my-3">{report.data?.status}</p>
            <p className="text-sm whitespace-pre-wrap">{report.data?.summary}</p>
            {report.data?.evidence.map((e) => (
              <article key={e.id} className="py-4 text-xs">
                <a href={e.url || e.source.url} target="_blank" rel="noreferrer">
                  {e.title} ↗
                </a>
                <p>{e.snippet}</p>
                <small>Retrieved {new Date(e.retrievedAt).toLocaleString()}</small>
              </article>
            ))}
          </RemoteState>
        </DialogContent>
      </Dialog>
    </>
  )
}
export function RecommendationsAdmin({ embedded = false }: { embedded?: boolean }) {
  const store = useStore()
  const recommendations = useResource<{
    method: string
    items: { variantId: string; name: string; sku: string; available: string; reason: string }[]
  }>('/admin/recommendations')
  const [explanation, setExplanation] = useState<{
    method: string
    summary?: string
    explanation?: string
    items?: { id: string; reason: string }[]
  } | null>(null)
  return (
    <>
      {!embedded && (
        <AdminHeading
          title="Recommendations, with context."
          description="Actual stock-based merchandising rules and optional model explanations."
        />
      )}
      <Panel title="Review reorder opportunities">
        <RemoteState {...recommendations}>
          {recommendations.data?.items.length ? (
            recommendations.data.items.map((i) => (
              <article className="border-b border-border py-4" key={i.variantId}>
                <b>{i.name}</b>
                <p className="text-xs mt-2">
                  {i.sku} · {i.available} available
                </p>
                <p className="text-xs text-muted-foreground mt-2">{i.reason}</p>
              </article>
            ))
          ) : (
            <EmptyState
              title="No reorder suggestions."
              description="There are no current low-stock candidates."
            />
          )}
          <p className="text-xs text-muted-foreground mt-4">
            Method: {recommendations.data?.method}. No purchase order is created automatically.
          </p>
        </RemoteState>
      </Panel>
      <Panel
        title="Optional AI explanation"
        className="mt-6"
        description="Requires an LLM key and model configured on the server."
      >
        <LiveForm
          label="Request explanation"
          submit={async (data) => {
            const result = await send<typeof explanation>('/recommendations/explain', 'POST', {
              goal: String(data.get('goal')),
              variantIds: [String(data.get('variant'))],
            })
            setExplanation(result.data)
          }}
        >
          <Field label="Shopping or merchandising goal" name="goal" required maxLength={500} />
          <label className="field">
            <span>Catalog candidate</span>
            <select className="select" name="variant" required>
              <option value="">Select a candidate</option>
              {store.products
                .filter((p) => p.active !== false)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.sku}
                  </option>
                ))}
            </select>
          </label>
        </LiveForm>
        {explanation && (
          <div role="status" className="mt-5 text-sm">
            <p>{explanation.method}</p>
            <p>{explanation.summary || explanation.explanation}</p>
            {explanation.items?.map((i) => (
              <p key={i.id}>{i.reason}</p>
            ))}
          </div>
        )}
      </Panel>
    </>
  )
}
