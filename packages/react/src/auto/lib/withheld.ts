import type { MaskedField } from "@supatype/client"
import type { ModelFieldDetails } from "@supatype/common/model-details"
import { foreignKeyColumn } from "../inputs/hooks/use-models.js"
import type { WithheldAccess } from "../parts.js"

/**
 * How a withheld value is told: `hidden` is certain, `unknown` is "hidden, or empty" for a rule that
 * reads the record, which the response cannot settle for one value. Declared once, by the padlock part.
 */
export type Withheld = WithheldAccess

/** The columns a read said may be withheld, by column name, with the scope of the rule. Made once per read. */
export type MaskedScopes = ReadonlyMap<string, MaskedField["scope"]>

export function maskedScopes(masked: readonly MaskedField[]): MaskedScopes {
  return new Map(masked.map((m) => [m.column, m.scope]))
}

/**
 * Whether a field's value in a read row may have been withheld by a field rule, and how surely. The
 * one place the table and the form decide it.
 *
 * A withheld value comes back as null, the same as an empty one, and the response names the columns
 * that carry a restriction, by database column: a linked record's is its key column. So only a null
 * in a named column counts: a value that came back is never hidden, and a null in any other column is
 * empty. A rule that reads the record can only say "hidden or empty" for one value.
 */
export function withheldOf(field: ModelFieldDetails, row: Readonly<Record<string, unknown>>, scopes: MaskedScopes): Withheld | undefined {
  const column = foreignKeyColumn(field) ?? field.name
  const scope = scopes.get(column)
  if (scope === undefined) return undefined
  const value = column in row ? row[column] : row[field.name]
  if (value !== null && value !== undefined) return undefined
  return scope === "row" ? "unknown" : "hidden"
}
