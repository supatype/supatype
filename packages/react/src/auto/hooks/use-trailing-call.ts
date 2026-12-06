import { useCallback, useEffect, useRef } from "react"

/**
 * A function that runs `fn` once, `ms` after the last time it was called, however many calls came
 * between. Its identity never changes, it runs the newest `fn`, and a call still waiting when the
 * component goes away is dropped.
 */
export function useTrailingCall(fn: () => void, ms: number): () => void {
  const latest = useRef(fn)
  latest.current = fn
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => { clearTimeout(timer.current) }, [])
  return useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { latest.current() }, ms)
  }, [ms])
}
