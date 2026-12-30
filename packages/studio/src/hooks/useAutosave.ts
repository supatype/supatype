import { useEffect, useRef, useState } from "react"

/** How long after the last change auto save waits before it saves. */
export const AUTOSAVE_DELAY_MS = 1000

/** The form auto save keeps saved. Everything but `values` must read the newest state when called. */
export interface AutosaveTarget {
  /** The values as rendered: a new object restarts the wait. */
  values: object
  /** The values as of now, to tell whether they moved since a save. */
  current: () => object
  /** Something differs from what is saved. */
  pending: () => boolean
  /** Why it cannot be saved as it is, or null. */
  blocked: () => string | null
  /** Writes what differs; false when it was not saved. */
  save: () => Promise<boolean>
  /** The form is going away with changes that were not saved. */
  lost: () => void
}

export interface Autosave {
  enabled: boolean
  saving: boolean
  /** Why nothing is being saved, while something waits. */
  waiting: string | null
  /** Something differs from what is saved. */
  unsaved: boolean
  /** Save now. True when nothing is left unsaved (or auto save is off). */
  flush: () => Promise<boolean>
  /** Stop saving, once any save on its way has landed: before a discard or a delete. */
  suspend: () => Promise<void>
  resume: () => void
}

interface Engine {
  latest: { current: { target: AutosaveTarget; enabled: boolean } }
  suspended: { current: boolean }
  due: () => boolean
  run: () => Promise<boolean>
  flush: () => Promise<boolean>
  suspend: () => Promise<void>
}

/** The saving itself, over refs only, so a timer or an unmounted view reads what is true now. */
function createEngine(latest: Engine["latest"], setSaving: (saving: boolean) => void): Engine {
  const suspended = { current: false }
  let inflight: Promise<boolean> | null = null
  // The values a save was refused for, or left as they were: not tried again until something changes.
  let settled: object | null = null
  const due = (): boolean => {
    const { target, enabled } = latest.current
    return enabled && !suspended.current && target.pending() && target.blocked() === null && settled !== target.current()
  }
  const run = (): Promise<boolean> => {
    if (inflight !== null) return inflight
    const sent = latest.current.target.current()
    setSaving(true)
    inflight = latest.current.target.save().catch(() => false).then((saved) => {
      const { target } = latest.current
      settled = !saved || (target.current() === sent && target.pending()) ? sent : null
      inflight = null
      setSaving(false)
      return saved
    })
    return inflight
  }
  const flush = async (): Promise<boolean> => {
    await inflight
    while (due()) if (!(await run())) return false
    const { target, enabled } = latest.current
    return !enabled || suspended.current || !target.pending()
  }
  const suspend = async (): Promise<void> => {
    suspended.current = true
    await inflight
  }
  return { latest, suspended, due, run, flush, suspend }
}

/** Saves at once when the tab is hidden or the form goes away, and asks before the page closes on unsaved changes. */
function useLeavingFlush(engine: Engine): void {
  useEffect(() => {
    const hidden = (): void => {
      if (document.visibilityState === "hidden") void engine.flush()
    }
    const closing = (event: BeforeUnloadEvent): void => {
      const { target, enabled } = engine.latest.current
      if (enabled && !engine.suspended.current && target.pending()) event.preventDefault()
    }
    document.addEventListener("visibilitychange", hidden)
    window.addEventListener("beforeunload", closing)
    return () => {
      document.removeEventListener("visibilitychange", hidden)
      window.removeEventListener("beforeunload", closing)
      void engine.flush().then((saved) => { if (!saved) engine.latest.current.target.lost() })
    }
  }, [engine])
}

/**
 * Debounced saving: {@link AUTOSAVE_DELAY_MS} after the last change, never two saves at once (a change
 * made during one is saved after it), nothing while nothing differs or a value does not pass.
 */
export function useAutosave(target: AutosaveTarget, enabled: boolean): Autosave {
  const latest = useRef({ target, enabled })
  latest.current = { target, enabled }
  const [saving, setSaving] = useState(false)
  const [engine] = useState(() => createEngine(latest, setSaving))

  useEffect(() => {
    if (saving || !engine.due()) return undefined
    const timer = setTimeout(() => { if (engine.due()) void engine.run() }, AUTOSAVE_DELAY_MS)
    return () => { clearTimeout(timer) }
  }, [engine, enabled, target.values, saving])
  useLeavingFlush(engine)

  const unsaved = target.pending()
  return {
    enabled,
    saving,
    unsaved,
    waiting: enabled && unsaved ? target.blocked() : null,
    flush: engine.flush,
    suspend: engine.suspend,
    resume: () => { engine.suspended.current = false },
  }
}
