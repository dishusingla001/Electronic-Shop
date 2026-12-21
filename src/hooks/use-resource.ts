import { useCallback, useEffect, useState } from 'react'
import { api, errorMessage, type Envelope } from '@/lib/api'
export function useResource<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null)
  const [dataPath, setDataPath] = useState<string | null>(null)
  const [meta, setMeta] = useState<Envelope<T>['meta']>()
  const [loading, setLoading] = useState(!!path)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const reload = useCallback(() => setRevision((n) => n + 1), [])
  useEffect(() => {
    let active = true
    setError('')
    setLoading(!!path)
    if (path)
      api<T>(path)
        .then((r) => {
          if (active) {
            setData(r.data)
            setDataPath(path)
            setMeta(r.meta)
          }
        })
        .catch((e) => active && setError(errorMessage(e)))
        .finally(() => active && setLoading(false))
    return () => {
      active = false
    }
  }, [path, revision])
  return {
    data: dataPath === path ? data : null,
    meta: dataPath === path ? meta : undefined,
    loading: loading && (dataPath !== path || data === null),
    refreshing: loading,
    error,
    reload,
  }
}
