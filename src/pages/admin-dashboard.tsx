import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useAuth } from '@/lib/auth'
import { useResource } from '@/hooks/use-resource'
import { minorMoney } from '@/lib/types'
import { AdminHeading, Panel } from '@/components/admin'
import { Field, LiveForm, RemoteState } from '@/components/remote'
interface Sales {
  orderCount: number
  grossCollectionsMinor: string
  netCollectionsMinor: string
  refundsMinor: string
  merchandiseMarginBeforeRefundsMinor: string
  currency: string
  series: { day: string; grossCollectionsMinor: string }[]
}
export function Overview() {
  const { user, can } = useAuth()
  const sales = useResource<Sales>(can('analytics:read') ? '/analytics/sales' : null)
  const links = [
    ['Products', '/admin/products', 'catalog:manage'],
    ['Inventory', '/admin/inventory', 'inventory:read'],
    ['Orders', '/admin/orders', 'orders:read'],
    ['Billing', '/admin/billing', 'payments:manage'],
    ['Customers', '/admin/customers', 'customers:read'],
    ['Suppliers', '/admin/suppliers', 'suppliers:manage'],
    ['Sales analytics', '/admin/analytics', 'analytics:read'],
    ['Market Intelligence', '/admin/market', 'market:read'],
  ]
  return (
    <>
      <AdminHeading
        title={`Welcome, ${user?.name || 'team'}.`}
        description="Your retail workspace, connected to the database."
      />
      {can('analytics:read') && (
        <RemoteState {...sales}>
          <div className="metric-grid">
            {[
              ['Settled orders', String(sales.data?.orderCount || 0)],
              ['Gross collections', minorMoney(sales.data?.grossCollectionsMinor || '0')],
              ['Net collections', minorMoney(sales.data?.netCollectionsMinor || '0')],
              ['Refunds', minorMoney(sales.data?.refundsMinor || '0')],
            ].map(([label, value]) => (
              <div className="metric-card" key={label}>
                <p>{label}</p>
                <strong>{value}</strong>
                <small>Last 30 days · Database</small>
              </div>
            ))}
          </div>
        </RemoteState>
      )}
      <Panel title="Your workspace">
        <div className="catalog-group-grid">
          {links
            .filter(([, , permission]) => can(permission))
            .map(([label, path]) => (
              <Link className="catalog-create-group" key={path} to={path}>
                <strong>{label}</strong>
                <span>Open workspace →</span>
              </Link>
            ))}
        </div>
      </Panel>
    </>
  )
}
export function SalesAnalytics() {
  const [range, setRange] = useState('')
  const sales = useResource<Sales>(`/analytics/sales${range}`)
  return (
    <>
      <AdminHeading
        title="A clear view of your business."
        description="Settled collections and immutable cost snapshots. Date bounds use UTC; the end date is exclusive."
      />
      <Panel title="Reporting period">
        <LiveForm
          label="Apply date range"
          submit={async (data) => {
            const from = new Date(String(data.get('from'))).toISOString()
            const to = new Date(String(data.get('to'))).toISOString()
            if (from >= to || new Date(to).getTime() - new Date(from).getTime() > 366 * 86400000)
              throw Error('Choose an increasing date range up to 366 days.')
            setRange(`?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
          }}
        >
          <Field label="From (inclusive UTC)" type="date" name="from" required />
          <Field label="To (exclusive UTC)" type="date" name="to" required />
        </LiveForm>
      </Panel>
      <div className="mt-6">
        <RemoteState {...sales}>
          <div className="metric-grid">
            {[
              ['Settled orders', String(sales.data?.orderCount || 0)],
              ['Gross collections', minorMoney(sales.data?.grossCollectionsMinor || '0')],
              ['Net collections', minorMoney(sales.data?.netCollectionsMinor || '0')],
              [
                'Merchandise margin before refunds',
                minorMoney(sales.data?.merchandiseMarginBeforeRefundsMinor || '0'),
              ],
            ].map(([label, value]) => (
              <div className="metric-card" key={label}>
                <p>{label}</p>
                <strong>{value}</strong>
                <small>Database · {sales.data?.currency}</small>
              </div>
            ))}
          </div>
          <Panel title="Daily settled collections">
            {sales.data?.series.length ? (
              <div className="chart" role="img" aria-label="Daily settled collections">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={sales.data.series.map((s) => ({
                      day: new Date(s.day).toISOString().slice(0, 10),
                      revenue: Number(s.grossCollectionsMinor) / 100,
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="day" />
                    <YAxis />
                    <Tooltip formatter={(value) => minorMoney(Number(value) * 100)} />
                    <Line dataKey="revenue" stroke="#8ea869" isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                No settled collections in this period.
              </p>
            )}
            <p className="text-xs text-muted-foreground mt-5">
              Net collections deduct successful refunds. Merchandise margin is before refunds and
              operating expenses.
            </p>
          </Panel>
        </RemoteState>
      </div>
    </>
  )
}
