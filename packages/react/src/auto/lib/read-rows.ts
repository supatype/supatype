import { isJsonObject } from "@supatype/common/record-checks"
import { messageOf } from "./text.js"

/** The rows a read gave back, or why there are none: a refusal is words, not an exception. */
export interface RowsRead {
  rows: Record<string, unknown>[]
  error: string | null
}

/** What a client read resolves to: rows or an error. Structural, so any table's builder fits. */
type Read = PromiseLike<{ data: unknown; error: { message: string } | null }>

/**
 * Awaits a client read as the signed-in person. A refusal (a rule that hides the table, a column
 * the person may not read) and a dropped connection both come back as `error`, with no rows.
 */
export async function readRows(read: Read): Promise<RowsRead> {
  try {
    const { data, error } = await read
    if (error !== null) return { rows: [], error: error.message }
    return { rows: Array.isArray(data) ? data.filter(isJsonObject) : [], error: null }
  } catch (cause) {
    return { rows: [], error: messageOf(cause, "The request failed") }
  }
}
