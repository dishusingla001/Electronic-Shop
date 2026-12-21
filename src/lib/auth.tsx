import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import {
  api,
  ApiError,
  errorMessage,
  refreshSession,
  sessionRequest,
  setSession,
  setAccount,
} from './api'
import type { User } from './types'
import { Button } from '@/components/ui/button'
interface Auth {
  user: User | null
  loading: boolean
  error: string
  can: (permission: string) => boolean
  login: (email: string, password: string, name?: string) => Promise<void>
  logout: () => Promise<void>
  reload: () => void
  syncUser: () => Promise<void>
}
const Context = createContext<Auth | null>(null)
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const channelRef = useRef<BroadcastChannel | null>(null)
  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    refreshSession()
      .then(() => api<User>('/auth/me'))
      .then(({ data }) => {
        if (active) {
          setUser(data)
          setAccount(data.id)
        }
      })
      .catch((e) => {
        if (active) {
          setUser(null)
          if (!(e instanceof ApiError && e.status === 401)) setError(errorMessage(e))
        }
      })
      .finally(() => active && setLoading(false))
    return () => {
      active = false
    }
  }, [revision])
  useEffect(() => {
    const clear = () => {
      setUser(null)
      setSession(null)
    }
    window.addEventListener('brandmart-signed-out', clear)
    const channel = new BroadcastChannel('brandmart-session')
    channelRef.current = channel
    channel.onmessage = (event) => {
      clear()
      if (event.data === 'login') {
        setLoading(true)
        setRevision((n) => n + 1)
      }
    }
    return () => {
      channel.close()
      if (channelRef.current === channel) channelRef.current = null
      window.removeEventListener('brandmart-signed-out', clear)
    }
  }, [])
  return (
    <Context.Provider
      value={{
        user,
        loading,
        error,
        can: (permission) => !!user?.permissions.includes(permission),
        reload: () => setRevision((n) => n + 1),
        syncUser: async () => {
          const me = await api<User>('/auth/me')
          setUser(me.data)
          setAccount(me.data.id)
        },
        login: async (email, password, name) => {
          const { data } = await sessionRequest<{ accessToken: string; user: User }>(
            name ? '/auth/register' : '/auth/login',
            { email, password, ...(name ? { name } : {}) },
          )
          setSession(data.accessToken, data.user.id)
          const me = await api<User>('/auth/me')
          setUser(me.data)
          setError('')
          channelRef.current?.postMessage('login')
        },
        logout: async () => {
          await sessionRequest('/auth/logout')
          setSession(null)
          setUser(null)
          channelRef.current?.postMessage('logout')
        },
      }}
    >
      {children}
    </Context.Provider>
  )
}
export const useAuth = () => {
  const value = useContext(Context)
  if (!value) throw Error('AuthProvider required')
  return value
}
export function RequireAuth({
  permission,
  staff = false,
}: {
  permission?: string
  staff?: boolean
}) {
  const { user, loading, error, reload } = useAuth()
  const location = useLocation()
  if (loading)
    return (
      <div className="container page" role="status">
        Checking your session…
      </div>
    )
  if (error)
    return (
      <div className="container page" role="alert">
        <p>{error}</p>
        <Button onClick={reload}>Try again</Button>
      </div>
    )
  if (!user)
    return (
      <Navigate
        to={`/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`}
        replace
      />
    )
  if (
    (permission && !user.permissions.includes(permission)) ||
    (staff && !user.roles.some((r) => r.role.key !== 'CUSTOMER'))
  )
    return (
      <div className="container page">
        <h1>Access restricted</h1>
        <p>Your account does not have permission to open this page.</p>
      </div>
    )
  return <Outlet />
}
