/**
 * The pure half of creating records on a drafts model: which function to call, what it answered,
 * and the rows read back in the order they were sent.
 *
 * One record goes through `supatype.create_record`, several through `supatype.create_records`,
 * which runs `create_record` for each inside one call, so a refused record takes the ones before it
 * with it. One call per row would not be all or nothing, and PostgREST cannot batch an RPC.
 */
import { isJsonObject } from "./json.js"

/**
 * The column the draft read-back carries a new record's key under, to put the rows in the order
 * they were sent, whatever the insert's select names. Removed before the caller sees a row.
 */
const ORDER_KEY = "__supatype_created_key"

/** The function a write of `body` creates its records through, and the `data` it sends. */
export function createCall(body: unknown): { fn: "create_record" | "create_records"; data: unknown } {
  if (Array.isArray(body) && body.length > 1) return { fn: "create_records", data: body }
  return { fn: "create_record", data: Array.isArray(body) ? body[0] : body }
}

/**
 * One record's key: its value for each key column, as text, in the model's key order. A one-field
 * key is a list of one.
 */
export type RecordKey = readonly string[]

/** The key a value stands for as text, or null when it is no key part: absent or null. */
function keyPart(value: unknown): string | null {
  return typeof value === "string" || typeof value === "number" || typeof value === "bigint" ? String(value) : null
}

/** `row`'s key by `columns`, or null when the row holds fewer parts than the key has fields. */
function keyOfRow(row: Record<string, unknown>, columns: readonly string[]): string[] | null {
  const parts = columns.map((column) => keyPart(row[column]))
  return parts.every((part): part is string => part !== null) ? parts : null
}

/**
 * The key of each row an update matched, by the model's key columns. A one-field key is the
 * column's value as it always was. A composite key is read whole or not at all: a row missing a
 * part is null for the lot, since a partial key would name a different record.
 */
export function keysOfRows(rows: readonly Record<string, unknown>[], columns: readonly string[]): RecordKey[] | null {
  if (columns.length === 1) return rows.map((row) => [String(row[columns[0] ?? ""])])
  const keys = rows.map((row) => keyOfRow(row, columns))
  return keys.every((key): key is string[] => key !== null) ? keys : null
}

/**
 * A record's key as the publishing functions take it: the text of a one-field key, as
 * `record_ids` carries it, and an object named by key column for a composite key.
 */
export function wireKey(columns: readonly string[], key: RecordKey): string | Record<string, string> {
  if (columns.length === 1) return key[0] ?? ""
  return Object.fromEntries(columns.map((column, i) => [column, key[i] ?? ""]))
}

/** A whole number reads the same quoted or not, so it is left bare, as `seat.eq.3`. */
const WHOLE_NUMBER = /^-?\d+$/

/** `value` as a PostgREST filter operand: bare when it is a whole number, else quoted so a comma or parenthesis in it cannot split the list. */
function filterOperand(value: string): string {
  return WHOLE_NUMBER.test(value) ? value : `"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`
}

/**
 * The conditions of an `or=(...)` filter matching any of `keys`, each by every key column:
 * `and(org.eq."acme",seat.eq.3),and(org.eq."beta",seat.eq.1)`. For the client's `.or()`, which adds
 * the parentheses.
 */
export function recordKeysFilter(columns: readonly string[], keys: readonly RecordKey[]): string {
  const each = keys.map((key) => `and(${columns.map((column, i) => `${column}.eq.${filterOperand(key[i] ?? "")}`).join(",")})`)
  return each.join(",")
}

/** The key one answer names: `record_id`, or for a composite model `record_key` holding every key column. */
function answeredKey(answer: unknown, columns: readonly string[]): RecordKey | null {
  if (!isJsonObject(answer)) return null
  if (columns.length === 1) {
    const id = answer["record_id"]
    return typeof id === "string" ? [id] : null
  }
  const key = answer["record_key"]
  return isJsonObject(key) ? keyOfRow(key, columns) : null
}

/** The new keys an answer names: `create_record`'s one object, or `create_records`' array of them. */
export function createdKeys(answer: unknown, columns: readonly string[]): RecordKey[] | null {
  const answers = Array.isArray(answer) ? answer : [answer]
  const keys = answers.map((one) => answeredKey(one, columns))
  return keys.every((key): key is RecordKey => key !== null) ? keys : null
}

/** The column alias the read-back carries key part `i` under: the one alias for a one-field key. */
function orderAlias(columns: readonly string[], i: number): string {
  return columns.length === 1 ? ORDER_KEY : `${ORDER_KEY}_${String(i)}`
}

/** What tells one record's key from another's when the rows are put back in order. */
function identityOf(key: RecordKey): string {
  return key.length === 1 ? (key[0] ?? "") : JSON.stringify(key)
}

/** The select the read-back sends: the insert's own, plus the key to order several rows by. */
export function readBackColumns(select: string | null, columns: readonly string[], count: number): string | undefined {
  if (count < 2) return select ?? undefined
  const aliases = columns.map((column, i) => `${orderAlias(columns, i)}:${column}`)
  return [select ?? "*", ...aliases].join(",")
}

/** The rows read back, in the order their records were sent, without the ordering key. */
export function inCreatedOrder(
  rows: readonly Record<string, unknown>[],
  keys: readonly RecordKey[],
  columns: readonly string[],
): Record<string, unknown>[] {
  if (keys.length < 2) return [...rows]
  const aliases = columns.map((_, i) => orderAlias(columns, i))
  const byKey = new Map<string, Record<string, unknown>>()
  for (const row of rows) {
    const rest = Object.fromEntries(Object.entries(row).filter(([name]) => !aliases.includes(name)))
    byKey.set(identityOf(aliases.map((alias) => String(row[alias]))), rest)
  }
  return keys.flatMap((key) => {
    const row = byKey.get(identityOf(key))
    return row === undefined ? [] : [row]
  })
}
