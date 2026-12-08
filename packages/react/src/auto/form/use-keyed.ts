import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react"
import { sameValue } from "./record-shape.js"

/** `value`, or the last value that held the same thing, so an inline object does not look new every render. */
export function useSteady<T>(value: T): T {
  const kept = useRef(value)
  if (!sameValue(kept.current, value)) kept.current = value
  return kept.current
}

/** The latest value, readable from a function that must not change when it does. */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value)
  ref.current = value
  return ref
}

/** What `useKeyed` gives: the value, how to change it, and how to read it as of the last change. */
export interface Keyed<T> {
  value: T
  set(update: (now: T) => T): void
  /** The value including changes not yet drawn, for a function that runs in the same tick as a change. */
  read(): T
  /** Files the kept value under another key, so it is still there when the lookup moves to that key. */
  moveTo(key: string): void
}

interface Kept<T> {
  key: string
  value: T
  /** How many changes this state has taken in, to tell whether a draw has seen all that were made. */
  applied: number
}

/**
 * State that belongs to one lookup: it reads as `empty` once the lookup changes, so one record's typing is never another's.
 *
 * A change is not seen by `value` until the next draw. `read` is: a mirror kept in step with every
 * `set`, so a save that runs right after a `setValue` sends what was just set. The mirror is only
 * written by `set` and `moveTo`, and brought back to what was drawn in a layout effect once the
 * draw has taken in every change made; never while drawing, since a draw may skip a change that is
 * still waiting, or be thrown away.
 */
export function useKeyed<T>(key: string, empty: T): Keyed<T> {
  const [kept, setKept] = useState<Kept<T>>({ key, value: empty, applied: 0 })
  const value = kept.key === key ? kept.value : empty
  const mirror = useRef({ key, value })
  const issued = useRef(0)
  useLayoutEffect(() => {
    if (kept.applied >= issued.current) mirror.current = { key, value }
  })
  const set = useCallback((update: (now: T) => T) => {
    const forKey = mirror.current.key
    issued.current += 1
    mirror.current = { key: forKey, value: update(mirror.current.value) }
    setKept((now) => ({ key: forKey, value: update(now.key === forKey ? now.value : empty), applied: now.applied + 1 }))
  }, [empty])
  const moveTo = useCallback((to: string) => {
    const from = mirror.current.key
    issued.current += 1
    mirror.current = { key: to, value: mirror.current.value }
    setKept((now) => ({ key: to, value: now.key === from ? now.value : empty, applied: now.applied + 1 }))
  }, [empty])
  const read = useCallback(() => mirror.current.value, [])
  return { value, set, read, moveTo }
}
