import { useCallback, useState } from "react"
import type { Row } from "./use-row-selection.js"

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
 * Runs bulk actions one at a time. A success unticks the rows and reads the list again; a failure
 * leaves them ticked and keeps the reason, so the person can try again or untick the one at fault.
 */
export function useBulkAction(rows: Row[], onDone: () => void): BulkActionState {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const start = useCallback(async (action: TableAction) => {
    setBusy(action.label)
    setError(null)
    try {
      await action.run(rows)
      onDone()
    } catch (thrown) {
      setError(messageOf(thrown))
    } finally {
      setBusy(null)
    }
  }, [rows, onDone])
  return { busy, error, start }
}
