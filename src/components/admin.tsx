import type { ReactNode } from 'react'
import { ArrowDownToLine, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
export function AdminHeading({
  title,
  description,
  actions,
}: {
  title: string
  description: string
  actions?: ReactNode
}) {
  return (
    <div className="admin-page-heading">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="admin-heading-actions">{actions}</div>
    </div>
  )
}
export function MetricCard({
  label,
  value,
  change,
  note = 'vs. previous period',
  icon: Icon,
}: {
  label: string
  value: string
  change: string
  note?: string
  icon: LucideIcon
}) {
  return (
    <div className="metric-card">
      <div className="metric-top">
        <span>{label}</span>
        <Icon />
      </div>
      <strong>{value}</strong>
      <small>
        <span>{change}</span>
        {note}
      </small>
    </div>
  )
}
export function Panel({
  title,
  description,
  action,
  children,
  className = '',
}: {
  title: string
  description?: string
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-heading">
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}
export function ExportButton({
  onClick,
  label = 'Export',
}: {
  onClick: () => void
  label?: string
}) {
  return (
    <Button variant="outline" size="sm" onClick={onClick}>
      <ArrowDownToLine />
      {label}
    </Button>
  )
}
