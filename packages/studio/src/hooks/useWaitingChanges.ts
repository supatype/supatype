import { useCallback, useContext, useEffect, useRef, useState } from "react"
import { AdminConfigContext } from "./useAdminConfig.js"
import { useAdminClient } from "./useAdminClient.js"
import { LocaleContext } from "./useLocale.js"
import { useOnReturn } from "./useTabActivity.js"
import { useOnContentChanged } from "../lib/content-changes.js"
import { readWaitingChanges, type WaitingChanges, type WaitingLanguage } from "../lib/waiting-changes.js"
import { waitingKey } from "../lib/publish-waiting.js"

/** How long after a save the list is read again, so a run of saves reads it once. */
export const WAITING_REFRESH_DELAY_MS = 500

export interface Waiting {
  /** Null until the first read answers. */
  changes: WaitingChanges | null
  error: string | null
  /** Reads again, and answers what was read, or null when it failed. */
  refresh: () => Promise<WaitingChanges | null>
  /** Takes entries out at once, by key, ahead of the next read. */
  drop: (keys: ReadonlySet<string>) => void
}

function useWaitingLanguage(): WaitingLanguage & { key: string } {
  const locale = useContext(LocaleContext)
  const codes = locale?.locales.map((l) => l.code) ?? []
  const current = locale?.currentLocale ?? "en"
  const fallback = locale?.defaultLocale ?? "en"
  return { codes, current, default: fallback, key: [current, fallback, ...codes].join(",") }
}

/** The read, where an answer that arrives after a newer request, or an unmount, is ignored. */
function useLatestRead(): Waiting {
  const client = useAdminClient()
  const config = useContext(AdminConfigContext)
  const language = useWaitingLanguage()
  const [changes, setChanges] = useState<WaitingChanges | null>(null)
  const [error, setError] = useState<string | null>(null)
  const turn = useRef(0)

  const refresh = useCallback(async (): Promise<WaitingChanges | null> => {
    const mine = ++turn.current
    try {
      const next = await readWaitingChanges(client, config?.models ?? [], language)
      if (mine !== turn.current) return next
      setChanges(next)
      setError(null)
      return next
    } catch (err) {
      if (mine === turn.current) setError(err instanceof Error ? err.message : "Could not look for changes")
      return null
    }
  }, [client, config, language.key])

  const drop = useCallback((keys: ReadonlySet<string>): void => {
    turn.current += 1
    setChanges((now) => (now === null ? null : { ...now, entries: now.entries.filter((e) => !keys.has(waitingKey(e))) }))
  }, [])

  useEffect(() => () => { turn.current += 1 }, [])
  return { changes, error, refresh, drop }
}

/**
 * The edits waiting to be published, read on mount, when `refreshKey` changes, after a save or
 * publish in this Studio, and when the window is returned to.
 */
export function useWaitingChanges(refreshKey?: string | number): Waiting {
  const waiting = useLatestRead()
  const { refresh } = waiting
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => { void refresh() }, [refresh, refreshKey])
  useOnReturn(() => { void refresh() })
  useOnContentChanged(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { void refresh() }, WAITING_REFRESH_DELAY_MS)
  })
  useEffect(() => () => { clearTimeout(timer.current) }, [])
  return waiting
}
