import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useStore } from '@/lib/store'
import { useAuth } from '@/lib/auth'
import { api, send, sessionRequest } from '@/lib/api'
import { useResource } from '@/hooks/use-resource'
import { Field, LiveForm, RemoteState } from '@/components/remote'
import { PageHeading, ProductCard, EmptyState } from '@/components/shared'
export function Assistant() {
  const store = useStore()
  const [ids, setIds] = useState<string[] | null>(null)
  return (
    <div className="container page">
      <PageHeading
        title="Let’s find your match."
        description="Find in-stock products using the backend’s catalog recommendation rules."
      />
      <div className="panel">
        <LiveForm
          label="Find recommendations"
          submit={async (data) => {
            const category = String(data.get('category') || '')
            const result = await api<{ items: { product: { variants: { id: string }[] } }[] }>(
              `/recommendations?limit=20${category ? `&categoryId=${category}` : ''}`,
            )
            const max = Number(data.get('budget')) || Infinity
            setIds(
              result.data.items
                .flatMap((i) => i.product.variants.map((v) => v.id))
                .filter(
                  (id) => (store.products.find((p) => p.id === id)?.price || Infinity) <= max,
                ),
            )
          }}
        >
          <label className="field">
            <span>Category</span>
            <select aria-label="Recommendation category" className="select" name="category">
              <option value="">Any category</option>
              {store.catalogCategories.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.parentSlug ? '— ' : ''}
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <Field label="Budget (₹, optional)" name="budget" type="number" min="0" step="0.01" />
        </LiveForm>
        <p className="text-xs text-muted-foreground mt-5">
          Recommendations use database availability and category rules. They do not verify accessory
          compatibility or predict demand.
        </p>
      </div>
      <RemoteState {...store}>
        {ids &&
          (ids.length ? (
            <div className="product-grid mt-8">
              {store.products
                .filter((p) => ids.includes(p.id))
                .map((p) => (
                  <ProductCard product={p} key={p.id} />
                ))}
            </div>
          ) : (
            <EmptyState
              title="No in-stock matches."
              description="Try another category or budget."
            />
          ))}
      </RemoteState>
    </div>
  )
}
interface Ticket {
  id: string
  topic: string
  message: string
  createdAt: string
  user?: { name: string; email: string }
}
export function Contact() {
  const { user } = useAuth()
  const [params] = useSearchParams()
  const tickets = useResource<Ticket[]>(user ? '/support/requests?limit=20' : null)
  return (
    <div className="container page">
      <PageHeading
        title="Here to help."
        description="Send an account support request. Your message is saved for the store team."
      />
      {user ? (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="panel">
            <LiveForm
              label="Send support request"
              submit={async (data) => {
                await send('/support/requests', 'POST', {
                  topic: String(data.get('topic')),
                  message: String(data.get('message')),
                })
                tickets.reload()
              }}
            >
              <Field
                label="Topic"
                name="topic"
                required
                maxLength={100}
                defaultValue={params.get('topic') || ''}
              />
              <label className="field full">
                <span>Message</span>
                <textarea className="select min-h-32" name="message" required maxLength={3000} />
              </label>
            </LiveForm>
            <p className="text-xs text-muted-foreground mt-5">
              No email or SMS is sent automatically.
            </p>
          </div>
          <section className="panel">
            <h2 className="text-xl mb-5">Support requests</h2>
            <RemoteState {...tickets}>
              {tickets.data?.length ? (
                tickets.data.map((t) => (
                  <article className="border-b border-border py-4" key={t.id}>
                    <b>{t.topic}</b>
                    <p className="text-sm mt-2 whitespace-pre-wrap">{t.message}</p>
                    <small>
                      {new Date(t.createdAt).toLocaleString()}
                      {t.user ? ` · ${t.user.name}` : ''}
                    </small>
                  </article>
                ))
              ) : (
                <p>No requests yet.</p>
              )}
            </RemoteState>
          </section>
        </div>
      ) : (
        <p>
          <Link className="text-link" to="/login?returnTo=/contact">
            Sign in to contact the store
          </Link>
        </p>
      )}
    </div>
  )
}
export function Account() {
  const { user, logout, syncUser } = useAuth()
  const profile = useResource<{ phone: string | null; marketingConsent: boolean }>('/customers/me')
  return (
    <div className="container page account-page">
      <PageHeading title="Your account" description={user?.email || ''} />
      <div className="account-grid">
        <section className="panel account-panel" aria-labelledby="profile-heading">
          <header className="account-section-heading">
            <h2 id="profile-heading">Profile</h2>
            <p>Manage your name and contact preferences.</p>
          </header>
          <LiveForm
            columns={1}
            label="Save profile"
            submit={async (data) => {
              await send('/users/me', 'PATCH', { name: String(data.get('name')) })
              await syncUser()
            }}
          >
            <Field
              label="Display name"
              name="name"
              required
              maxLength={100}
              defaultValue={user?.name}
            />
          </LiveForm>
          <RemoteState {...profile}>
            <div className="account-preferences">
              <h3>Contact preferences</h3>
              <LiveForm
                columns={1}
                label="Save preferences"
                submit={async (data) => {
                  await send('/customers/me', 'PATCH', {
                    phone: String(data.get('phone')).trim() || null,
                    marketingConsent: data.get('consent') === 'on',
                  })
                  profile.reload()
                }}
              >
                <Field
                  label="Phone number"
                  name="phone"
                  type="tel"
                  autoComplete="tel"
                  maxLength={30}
                  defaultValue={profile.data?.phone || ''}
                />
                <label className="filter-check">
                  <input
                    name="consent"
                    type="checkbox"
                    defaultChecked={profile.data?.marketingConsent}
                  />
                  I consent to marketing updates
                </label>
              </LiveForm>
            </div>
          </RemoteState>
        </section>
        <section className="panel account-panel" aria-labelledby="password-heading">
          <header className="account-section-heading">
            <h2 id="password-heading">Change password</h2>
            <p>Choose a strong password to keep your account secure.</p>
          </header>
          <LiveForm
            columns={1}
            label="Change password"
            submit={async (data) => {
              await sessionRequest('/auth/change-password', {
                currentPassword: String(data.get('current')),
                newPassword: String(data.get('next')),
              })
              await logout()
            }}
          >
            <Field
              label="Current password"
              name="current"
              type="password"
              required
              autoComplete="current-password"
            />
            <Field
              label="New password"
              name="next"
              type="password"
              minLength={12}
              maxLength={128}
              pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{12,128}"
              required
              autoComplete="new-password"
            />
          </LiveForm>
          <p className="form-help">
            Use at least 12 characters, including an uppercase letter, a lowercase letter and a
            number. Changing your password signs you out on all devices.
          </p>
        </section>
      </div>
    </div>
  )
}
