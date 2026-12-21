import { useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/lib/auth'
import { errorMessage } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/remote'
export function AuthPage({ register = false }: { register?: boolean }) {
  const auth = useAuth()
  const [params] = useSearchParams()
  const value = params.get('returnTo') || '/'
  const returnTo =
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.startsWith('/login') &&
    !value.startsWith('/register') &&
    !value.includes('\\')
      ? value
      : '/'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (auth.loading)
    return (
      <div className="container page" role="status">
        Checking your session…
      </div>
    )
  if (auth.user) return <Navigate to={returnTo} replace />
  return (
    <div className="container page">
      <div className="panel max-w-lg mx-auto">
        <h1 className="text-3xl font-bold mb-3">
          {register ? 'Welcome to BrandMart.' : 'Welcome back.'}
        </h1>
        <p className="text-sm text-muted-foreground mb-6">
          {register ? 'Create your customer account.' : 'Sign in to your account.'}
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            if (busy) return
            const data = new FormData(e.currentTarget)
            setBusy(true)
            setError('')
            try {
              await auth.login(
                String(data.get('email')),
                String(data.get('password')),
                register ? String(data.get('name')).trim() : undefined,
              )
            } catch (e) {
              setError(errorMessage(e))
            } finally {
              setBusy(false)
            }
          }}
        >
          <fieldset disabled={busy} className="space-y-5">
            {register && (
              <Field label="Full name" name="name" required maxLength={100} autoComplete="name" />
            )}
            <Field
              label="Email address"
              name="email"
              type="email"
              required
              maxLength={254}
              autoComplete="username"
            />
            <Field
              label="Password"
              name="password"
              type="password"
              required
              minLength={register ? 12 : 1}
              maxLength={128}
              pattern={register ? '(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{12,128}' : undefined}
              autoComplete={register ? 'new-password' : 'current-password'}
            />
            {register && (
              <p className="text-xs text-muted-foreground">
                Use at least 12 characters with uppercase and lowercase letters and a number.
              </p>
            )}
            {error && (
              <p role="alert" className="text-red-700 text-sm">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'}
            </Button>
          </fieldset>
        </form>
        <p className="text-xs mt-6">
          {register ? 'Already have an account?' : 'New to BrandMart?'}{' '}
          <Link
            className="text-link"
            to={`${register ? '/login' : '/register'}?returnTo=${encodeURIComponent(returnTo)}`}
          >
            {register ? 'Sign in' : 'Create an account'}
          </Link>
        </p>
      </div>
    </div>
  )
}
