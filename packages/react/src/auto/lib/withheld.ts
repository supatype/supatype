import type { MaskedField } from "@supatype/client"

/**
 * How a withheld value is told: `hidden` is certain, `unknown` is "hidden, or empty" for a rule that
 * reads the record, which the response cannot settle for one value.
 */
export type Withheld = "hidden" | "unknown"

/**
 * Whether a value that came back may have been withheld by a field rule, and how surely.
 *
 * A withheld value comes back as null, the same as an empty one, and the response names the columns
 * that carry a restriction. So only a null in a named column counts: a value that came back is never
 * hidden, and a null in any other column is empty. A rule that reads the record can only say "hidden
 * or empty" for one value.
 */
export function withheldAccess(masked: readonly MaskedField[], column: string, value: unknown): Withheld | undefined {
  if (value !== null && value !== undefined) return undefined
  const named = masked.find((m) => m.column === column)
  if (named === undefined) return undefined
  return named.scope === "row" ? "unknown" : "hidden"
}
