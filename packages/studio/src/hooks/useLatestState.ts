import { useCallback, useRef, useState, type RefObject } from "react"

export type Updater<T> = (next: T | ((previous: T) => T)) => void

function isUpdater<T>(next: T | ((previous: T) => T)): next is (previous: T) => T {
  return typeof next === "function"
}

/**
 * State with a ref that holds the newest value the moment it is set, before React renders it. A save
 * running outside a render (a timer, a record being left) reads the ref.
 */
export function useLatestState<T extends object | null>(initial: T): [T, Updater<T>, RefObject<T>] {
  const [state, setState] = useState<T>(initial)
  const latest = useRef<T>(state)
  const set = useCallback((next: T | ((previous: T) => T)) => {
    latest.current = isUpdater(next) ? next(latest.current) : next
    setState(() => latest.current)
  }, [])
  return [state, set, latest]
}
