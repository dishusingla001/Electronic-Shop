export class ApiError extends Error {
  status: number
  code: string
  requestId?: string
  constructor(message: string, status: number, code = 'REQUEST_FAILED', requestId?: string) {
    super(message)
    this.status = status
    this.code = code
    this.requestId = requestId
  }
}
export interface Envelope<T> {
  data: T
  meta?: { page: number; limit: number; total: number; pages: number }
}
let token: string | null = null
let accountId = ''
let refreshFlight: Promise<void> | null = null
let sessionQueue: Promise<unknown> = Promise.resolve()
function sessionExclusive<T>(action: () => Promise<T>): Promise<T> {
  const result = sessionQueue
    .catch(() => {})
    .then(() =>
      navigator.locks ? navigator.locks.request('brandmart-session-cookie', action) : action(),
    )
  sessionQueue = result.then(
    () => {},
    () => {},
  )
  return result
}
export const setSession = (value: string | null, id = '') => {
  token = value
  accountId = id
}
export const setAccount = (id: string) => {
  accountId = id
}
const base = import.meta.env.VITE_API_URL || '/api/v1'
async function raw<T>(path: string, init: RequestInit = {}): Promise<Envelope<T>> {
  let response: Response
  try {
    response = await fetch(`${base}${path}`, {
      ...init,
      credentials: 'include',
      signal: init.signal || AbortSignal.timeout(25000),
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    })
  } catch {
    throw new ApiError(
      'Cannot reach BrandMart. Check your connection and try again.',
      0,
      'NETWORK_ERROR',
    )
  }
  if (response.status === 204) return { data: undefined as T }
  if (response.ok && !response.headers.get('content-type')?.includes('application/json'))
    return { data: (await response.text()) as T }
  const body = await response.json().catch(() => null)
  if (!response.ok)
    throw new ApiError(
      Array.isArray(body?.error?.details)
        ? body.error.details
            .map(
              (detail: { path?: string; message?: string }) =>
                `${detail.path || 'Field'}: ${detail.message || 'Invalid value'}`,
            )
            .join('; ')
        : body?.error?.message || 'The request could not be completed.',
      response.status,
      body?.error?.code,
      body?.error?.requestId,
    )
  return body as Envelope<T>
}
export function refreshSession(): Promise<void> {
  if (!refreshFlight) {
    const rotate = async () => {
      const result = await raw<{ accessToken: string }>('/auth/refresh', { method: 'POST' })
      token = result.data.accessToken
    }
    refreshFlight = sessionExclusive(rotate).finally(() => {
      refreshFlight = null
    })
  }
  return refreshFlight
}
export const sessionRequest = <T>(path: string, body?: unknown) =>
  sessionExclusive(() =>
    raw<T>(path, { method: 'POST', ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }),
  )
export async function api<T>(path: string, init: RequestInit = {}): Promise<Envelope<T>> {
  const previous = token
  try {
    return await raw<T>(path, init)
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status === 401 &&
      previous &&
      !path.startsWith('/auth/')
    ) {
      try {
        if (token === previous) await refreshSession()
      } catch (refreshError) {
        if (refreshError instanceof ApiError && refreshError.status === 401) {
          setSession(null)
          window.dispatchEvent(new Event('brandmart-signed-out'))
        }
        throw refreshError
      }
      return raw<T>(path, init)
    }
    throw error
  }
}
export const send = <T>(path: string, method: string, body?: unknown) =>
  api<T>(path, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })
// Retain the same command key on an uncertain network outcome, including after reload.
export async function command<T>(path: string, body?: unknown): Promise<Envelope<T>> {
  const fingerprint = `brandmart-command:${accountId}:${path}:${JSON.stringify(body)}`
  const key = sessionStorage.getItem(fingerprint) || crypto.randomUUID()
  sessionStorage.setItem(fingerprint, key)
  const result = await api<T>(path, {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  sessionStorage.removeItem(fingerprint)
  return result
}
export async function allPages<T>(path: string): Promise<T[]> {
  const result: T[] = []
  for (let page = 1; ; page++) {
    const response = await api<T[]>(
      `${path}${path.includes('?') ? '&' : '?'}limit=100&page=${page}`,
    )
    result.push(...response.data)
    if (!response.meta || page >= response.meta.pages) return result
  }
}
export const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : 'Something went wrong. Please try again.'
