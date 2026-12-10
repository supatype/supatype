/**
 * The pure half of `increment` and `decrement`: what the caller may add, which row a filter names,
 * what is sent, and how the function's answer is read.
 *
 * Both go through `supatype.increment`, which adds every delta to its column in one statement
 * and changes exactly one row, named by its primary key. A decrement is the same call with every
 * sign flipped.
 */
import { SupatypeError } from "./errors.js"
import { parseRowsExactly } from "./exact-response.js"
import { GENERATED_CLIENT_IMPORT } from "./generated-client.js"
import { isJsonObject } from "./json.js"

/** An amount to add: a number, or a bigint for a column a double cannot hold. */
export type Delta = number | bigint

/** The amount a column takes: a number or bigint when it holds one (null allowed), else never. */
type DeltaOf<TColumn> = unknown extends TColumn
  ? Delta
  : [NonNullable<TColumn>] extends [never]
    ? never
    : [NonNullable<TColumn>] extends [Delta]
      ? Delta
      : never

/**
 * What `increment` and `decrement` take: an amount for each of the row's number columns. A column
 * of any other type takes `never`, so naming it is a type error. A row type that does not name its
 * columns (an untyped client) accepts any column.
 */
export type IncrementDeltas<TRow> = { readonly [K in keyof TRow]?: DeltaOf<TRow[K]> }

/**
 * The amounts one call passes, checked against the row: {@link IncrementDeltas}, and no name the row
 * does not have. A parameter of its own on each method, so a client typed to one database still
 * widens to a client of any database.
 */
export type ExactDeltas<TRow, TDeltas> = IncrementDeltas<TRow> & {
  readonly [K in Exclude<keyof TDeltas, keyof TRow>]: never
}

export type IncrementOperation = "increment" | "decrement"

/** One call: what the table client knows when `increment()` or `decrement()` is called. */
export interface IncrementCall {
  readonly operation: IncrementOperation
  readonly table: string
  /** The table's key, or null when the client was never told it. */
  readonly primaryKey: string | null
  /** The amounts as the caller wrote them, signs not yet applied. */
  readonly deltas: Readonly<Record<string, unknown>>
}

/** Whether `value` is an object of amounts, as a framework binding passes them. */
export function isDeltas(value: unknown): value is Record<string, Delta> {
  return isJsonObject(value) && Object.values(value).every((v) => typeof v === "number" || typeof v === "bigint")
}

function negate(value: unknown): unknown {
  return typeof value === "number" || typeof value === "bigint" ? -value : value
}

/** The `deltas` the function receives: as written for an increment, every sign flipped for a decrement. */
export function signedDeltas(call: IncrementCall): Record<string, unknown> {
  if (call.operation === "increment") return { ...call.deltas }
  return Object.fromEntries(Object.entries(call.deltas).map(([column, delta]) => [column, negate(delta)]))
}

function refuse(message: string): SupatypeError {
  return new SupatypeError({ message })
}

/** The filters a write holds: every parameter except `select`. */
function filterEntries(params: URLSearchParams): [string, string][] {
  return [...params].filter(([name]) => name !== "select")
}

/**
 * The record the call's filter names, or why the filter does not name exactly one by key.
 *
 * Refused before anything is sent: a looser filter could change more than the row the caller meant.
 */
export function recordIdOf(call: IncrementCall, params: URLSearchParams): string | SupatypeError {
  const { operation, table, primaryKey } = call
  if (primaryKey === null) {
    return refuse(
      `${operation} needs to know the primary key of "${table}", and this client does not have it: either the client was not generated ` +
        `with it, or the model has no single primary key column (a composite key is not supported). ` +
        `Regenerate the client with supatype push or supatype generate, and import it from ${GENERATED_CLIENT_IMPORT}.`,
    )
  }
  const filters = filterEntries(params)
  const [first] = filters
  if (first === undefined) {
    return refuse(`${operation} needs a filter that names the row: .eq("${primaryKey}", id)`)
  }
  if (filters.length > 1) {
    return refuse(`${operation} takes exactly one filter, an eq on "${primaryKey}", and this has ${filters.length}`)
  }
  const [column, value] = first
  if (column !== primaryKey) {
    return refuse(`${operation} finds its row by the primary key of "${table}", which is "${primaryKey}", not "${column}"`)
  }
  if (!value.startsWith("eq.")) {
    return refuse(`${operation} needs an eq filter on "${primaryKey}", not another operator`)
  }
  return value.slice("eq.".length)
}

/** Why the amounts cannot be sent (none, or one that is not a finite number or a bigint), or null when they can. */
export function deltasRefusal(call: IncrementCall): SupatypeError | null {
  const entries = Object.entries(call.deltas)
  if (entries.length === 0) return refuse(`${call.operation} needs at least one amount, such as { points: 1 }`)
  for (const [column, delta] of entries) {
    if (typeof delta === "bigint") continue
    if (typeof delta !== "number") return refuse(`${call.operation} takes a number or bigint for "${column}"`)
    if (!Number.isFinite(delta)) return refuse(`${call.operation} takes a finite number for "${column}", not ${delta}`)
  }
  return null
}

/** The error to give when the server has no `increment` function: an engine that predates it. */
export function engineLacksIncrement(error: SupatypeError): SupatypeError | null {
  if (error.code !== "PGRST202") return null
  return new SupatypeError({
    message: "This project's engine does not have increment yet. Update the Supatype engine, then run supatype push.",
    status: error.status ?? 404,
    code: error.code,
  })
}

/**
 * The columns the function returned, with their new values, read from its body.
 *
 * Read as a row is read, so a bigint or numeric column keeps its digits.
 */
export function returnedColumns(text: string, table: string, status: number): Record<string, unknown> | SupatypeError {
  const missing = new SupatypeError({ message: "increment answered without the new values", status })
  if (text.trim() === "") return missing
  const parsed = parseRowsExactly(text, table)
  if (!parsed.ok) return new SupatypeError({ message: parsed.message, status })
  return isJsonObject(parsed.value) ? parsed.value : missing
}

/** The commas of `select` that sit outside any parentheses: `a, b(c, d)` is two items, not three. */
function selectItems(select: string): string[] {
  const items: string[] = []
  let depth = 0
  let current = ""
  for (const ch of select) {
    if (ch === "(") depth += 1
    if (ch === ")") depth -= 1
    if (ch === "," && depth === 0) {
      items.push(current.trim())
      current = ""
    } else {
      current += ch
    }
  }
  items.push(current.trim())
  return items.filter((item) => item !== "")
}

/** Where one select item puts a value, and which returned column feeds it (null: nothing may overwrite it). */
type SelectTarget = { readonly key: string; readonly source: string | null }

/** The output key and source of a select item: an embed or a cast fills its key, but with nothing of ours. */
function targetOf(item: string): SelectTarget {
  const embedAt = item.indexOf("(")
  if (embedAt !== -1) return { key: embedKey(item.slice(0, embedAt)), source: null }
  const cast = item.indexOf("::")
  const head = cast === -1 ? item : item.slice(0, cast)
  const colon = head.indexOf(":")
  const key = colon === -1 ? head : head.slice(0, colon)
  return { key: key.trim(), source: cast === -1 ? (colon === -1 ? head : head.slice(colon + 1)).trim() : null }
}

/** The key an embed's rows sit under: its alias, else its name without a `!hint`. */
function embedKey(head: string): string {
  const colon = head.indexOf(":")
  const name = colon === -1 ? head : head.slice(0, colon)
  return (colon === -1 ? (name.split("!")[0] ?? name) : name).trim()
}

/**
 * `row` with each column the function returned set to the function's value, so the caller sees the
 * value its own add produced. Follows the select's own items: `alias:column` sets `alias`, a plain
 * column or `*` sets that column, and a cast (`column::text`) or an embed is left as the read
 * returned it. A select that leaves a column out stays without it.
 */
export function withReturned(
  row: Record<string, unknown>,
  returned: Record<string, unknown>,
  select: string | null,
): Record<string, unknown> {
  const copy = { ...row }
  const targets = selectItems(select ?? "*").map(targetOf)
  const left = new Set(targets.filter((t) => t.source === null).map((t) => t.key))
  for (const { key, source } of targets) {
    if (source === "*") {
      for (const [column, value] of Object.entries(returned)) {
        if (column in copy && !left.has(column)) copy[column] = value
      }
    } else if (source !== null && source in returned && key in copy) {
      copy[key] = returned[source]
    }
  }
  return copy
}
