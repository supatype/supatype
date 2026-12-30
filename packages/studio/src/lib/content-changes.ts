import { useEffect, useRef } from "react"

/**
 * Says when content was saved or published in this Studio, so what summarises it elsewhere on screen
 * (the count of waiting edits, a list's badges) reads again without polling.
 *
 * `write` is any save or publishing act. `bulk-publish` is many records published at once from
 * outside their own screens, which a screen holding one of them would not otherwise hear of.
 */
export type ContentChange = "write" | "bulk-publish"

type Listener = (change: ContentChange) => void

const listeners = new Set<Listener>()

export function contentChanged(change: ContentChange = "write"): void {
  for (const listener of listeners) listener(change)
}

/** Calls `listener` for each change while the component is mounted. */
export function useOnContentChanged(listener: Listener): void {
  const latest = useRef(listener)
  latest.current = listener
  useEffect(() => {
    const heard: Listener = (change) => { latest.current(change) }
    listeners.add(heard)
    return () => { listeners.delete(heard) }
  }, [])
}
