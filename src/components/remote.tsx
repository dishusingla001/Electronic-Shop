import { useState, type FormEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { errorMessage } from '@/lib/api'
import { Button } from './ui/button'
import { Input } from './ui/input'
export function RemoteState({
  loading,
  error,
  reload,
  children,
}: {
  loading: boolean
  error: string
  reload: () => void
  children: ReactNode
}) {
  if (loading)
    return (
      <div className="p-8" role="status">
        Loading from BrandMart…
      </div>
    )
  if (error)
    return (
      <div className="p-8" role="alert">
        <p className="mb-4">{error}</p>
        <Button onClick={reload} variant="outline">
          Try again
        </Button>
      </div>
    )
  return children
}
export function ActionButton({
  action,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Button>, 'onClick'> & { action: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false)
  return (
    <Button
      {...props}
      disabled={busy || props.disabled}
      onClick={async () => {
        setBusy(true)
        try {
          await action()
        } catch (e) {
          toast.error(errorMessage(e))
        } finally {
          setBusy(false)
        }
      }}
    >
      {busy ? 'Please wait…' : children}
    </Button>
  )
}
export function LiveForm({
  children,
  submit,
  label = 'Save changes',
  onSuccess,
  columns = 2,
}: {
  children: ReactNode
  submit: (data: FormData) => Promise<unknown>
  label?: string
  onSuccess?: () => void
  columns?: 1 | 2
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const handle = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    const data = new FormData(e.currentTarget)
    setBusy(true)
    setError('')
    try {
      await submit(data)
      toast.success('Saved successfully')
      onSuccess?.()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={handle} className="live-form">
      <fieldset disabled={busy} className="min-w-0">
        <div className={`form-grid${columns === 1 ? ' form-grid-single' : ''}`}>{children}</div>
        {error && (
          <p role="alert" className="text-red-700 text-sm mt-4">
            {error}
          </p>
        )}
        <Button type="submit" className="form-submit" disabled={busy}>
          {busy ? 'Saving…' : label}
        </Button>
      </fieldset>
    </form>
  )
}
export function Field({ label, ...props }: React.ComponentProps<typeof Input> & { label: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      <Input {...props} />
    </label>
  )
}
export function Pagination({
  page,
  pages,
  onChange,
}: {
  page: number
  pages: number
  onChange: (page: number) => void
}) {
  return (
    <div className="flex items-center gap-3 mt-5 text-xs">
      <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        Previous
      </Button>
      <span>
        Page {page} of {Math.max(1, pages)}
      </span>
      <Button
        variant="outline"
        size="sm"
        disabled={page >= pages}
        onClick={() => onChange(page + 1)}
      >
        Next
      </Button>
    </div>
  )
}
