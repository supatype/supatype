import { useCallback, useRef, useState } from "react"
import type { Row } from "../lib/list-types.js"

/** A bulk action: a button over the ticked rows that does one thing to them. */
export interface TableAction {
  label: string
  /** Called with the ticked rows. Throw, or reject, to refuse: the message is shown and the rows stay ticked. */
  run: (rows: Row[]) => void | Promise<void>
  variant?: "primary" | "secondary" | "ghost" | "danger" | undefined
}

export interface BulkActionState {
  /** The label of the action running now, or null. */
  busy: string | null
  /** Why the last action failed, or null. */
  error: string | null
  start(action: TableAction): Promise<void>
}

function messageOf(thrown: unknown): string {
  return thrown instanceof Error ? thrown.message : String(thrown)
}

/**
 * Runs bulk actions one at a time. A success calls `onDone` (the list unticks the rows and reads
 * again); a failure leaves them ticked and keeps the reason, so the person can try again or untick
 * the one at fault. `start` keeps its identity while the ticked rows do, whatever `onDone` is.
 */
export function useBulkAction(rows: Row[], onDone: () => void): BulkActionState {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const done = useRef(onDone)
  done.current = onDone
  const start = useCallback(async (action: TableAction) => {
    setBusy(action.label)
    setError(null)
    try {
      await action.run(rows)
      done.current()
    } catch (thrown) {
      setError(messageOf(thrown))
    } finally {
      setBusy(null)
    }
  }, [rows])
  return { busy, error, start }
}
