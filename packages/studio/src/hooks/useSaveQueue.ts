import { useCallback, useRef } from "react"

/** Runs one save at a time: one asked for while another is on its way starts when that one is done. */
export function useSaveQueue(): <T>(work: () => Promise<T>) => Promise<T> {
  const running = useRef<Promise<unknown> | null>(null)
  return useCallback(<T>(work: () => Promise<T>): Promise<T> => {
    const next = running.current === null ? work() : running.current.then(work, work)
    const settled: Promise<void> = next.then(() => undefined, () => undefined).then(() => {
      if (running.current === settled) running.current = null
    })
    running.current = settled
    return next
  }, [])
}
