"use client"

import { useSubscription } from "../../useSubscription.js"

export interface LiveRefetchProps {
  table: string
  refetch: () => void
}

/**
 * Reads the list again whenever the server says a row of the table changed, or that it skipped
 * changes it could not read. Drawn only by a table that asked for `live`, so one that did not
 * opens no subscription.
 */
export function LiveRefetch({ table, refetch }: LiveRefetchProps): null {
  useSubscription(`auto-table:${table}`, { table, callback: refetch, onChangesSkipped: refetch })
  return null
}
