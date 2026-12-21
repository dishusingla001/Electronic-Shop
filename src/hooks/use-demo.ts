import { useEffect, useState } from 'react'
export type DemoState = 'ready' | 'loading' | 'empty' | 'error'
export function useDemo() {
  const [state, setState] = useState<DemoState>('loading')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const id = setTimeout(() => setState('ready'), 450)
    return () => clearTimeout(id)
  }, [revision])
  return {
    state,
    setState,
    reload: () => {
      setState('loading')
      setRevision((n) => n + 1)
    },
  }
}
