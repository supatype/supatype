/**
 * A read that joins cannot be asked of a draft view, which has no foreign keys. Its answer is the
 * published one, with the drafts' values laid over the columns each row already has, matched by the
 * table's key. Joined rows stay as published.
 */
import { rawRows, writeRows, type RawRow } from "./drafts-raw.js"

/** Keys asked for in one request, to keep its address short enough for a gateway. */
const KEYS_PER_READ = 50

/** Which column each name in a row holds. */
export type ColumnOf = (name: string) => string | undefined

/** The select string's own items: split at commas outside brackets and quotes. */
function itemsOf(select: string): string[] {
  const items: string[] = []
  let depth = 0
  let quoted = false
  let from = 0
  for (let at = 0; at < select.length; at += 1) {
    const char = select[at]
    if (char === '"') quoted = !quoted
    else if (quoted) continue
    else if (char === "(") depth += 1
    else if (char === ")") depth -= 1
    else if (char === "," && depth === 0) {
      items.push(select.slice(from, at))
      from = at + 1
    }
  }
  items.push(select.slice(from))
  return items.map((item) => item.trim()).filter((item) => item !== "")
}

/** An embed carries a list of its own; `count()` and `price.sum()` carry none. */
const isEmbed = (item: string): boolean => item.includes("(") && !item.includes("()")

export function isJoined(select: string | null): boolean {
  return select !== null && itemsOf(select).some(isEmbed)
}

const unquoted = (name: string): string => name.trim().replace(/^"(.*)"$/, "$1")

/** `alias:column` as the name the row has and the column it holds. A cast or a JSON path holds no column as it is. */
function renamed(item: string): [string, string | undefined] {
  const at = item.search(/(?<!:):(?!:)/)
  const column = item.slice(at + 1)
  const name = unquoted(at === -1 ? column : item.slice(0, at))
  return [name, /::|->|\(/.test(column) ? undefined : unquoted(column)]
}

/** Which column of the table each name of a row holds, or null where that cannot be told (a spread embed). */
export function columnsOf(select: string): ColumnOf | null {
  const items = itemsOf(select)
  if (items.some((item) => item.startsWith("..."))) return null
  const named = new Map<string, string | undefined>()
  for (const item of items) {
    if (item === "*") continue
    // An embed's name in the row is its alias, else the table it names, without any hint.
    const [name, column] = isEmbed(item) ? [renamed(item.slice(0, item.indexOf("(")))[0].split("!")[0] ?? "", undefined] : renamed(item)
    named.set(name, column)
  }
  const all = items.includes("*")
  return (name) => (named.has(name) ? named.get(name) : all ? name : undefined)
}

/** The key of a row as its values' text, or null when the row does not hold every key column. */
function keyOf(row: RawRow, names: readonly string[]): string[] | null {
  const values = names.map((name) => row.get(name))
  return values.every((value): value is string => value !== undefined && value !== "null") ? values : null
}

/** A value as a filter takes it: text is quoted, a number keeps the digits the server sent. */
function filterValue(raw: string): string {
  if (!raw.startsWith('"')) return raw
  return `"${String(JSON.parse(raw)).replace(/["\\]/g, "\\$&")}"`
}

/** The query that reads the drafts of these keys. */
export function keyFilter(key: readonly string[], values: readonly string[][]): URLSearchParams {
  const [first] = key
  if (key.length === 1 && first !== undefined) {
    return new URLSearchParams({ select: "*", [first]: `in.(${values.map(([value]) => filterValue(value ?? "")).join(",")})` })
  }
  const one = (row: readonly string[]): string => `and(${key.map((column, at) => `${column}.eq.${filterValue(row[at] ?? "")}`).join(",")})`
  return new URLSearchParams({ select: "*", or: `(${values.map(one).join(",")})` })
}

/** The names a row gives the key columns, or null when the select did not ask for all of them. */
function keyNames(rows: readonly RawRow[], key: readonly string[], columnOf: ColumnOf): string[] | null {
  const held = [...(rows[0]?.keys() ?? [])]
  const names = key.map((column) => held.find((name) => columnOf(name) === column))
  return names.every((name): name is string => name !== undefined) ? names : null
}

function layRow(row: RawRow, draft: RawRow | undefined, columnOf: ColumnOf): RawRow {
  if (draft === undefined) return row
  return new Map([...row].map(([name, value]) => [name, draft.get(columnOf(name) ?? "") ?? value]))
}

export interface Joined {
  body: string
  select: string
  /** The table's key columns. */
  key: readonly string[]
  /** The draft rows a query names, as the answer's text; null when they cannot be read. */
  read: (query: URLSearchParams) => Promise<string | null>
}

async function draftsByKey({ key, read }: Joined, values: string[][]): Promise<Map<string, RawRow> | null> {
  const drafts = new Map<string, RawRow>()
  for (let from = 0; from < values.length; from += KEYS_PER_READ) {
    const answer = await read(keyFilter(key, values.slice(from, from + KEYS_PER_READ)))
    const found = answer === null ? null : rawRows(answer)
    if (found === null) return null
    for (const draft of found.rows) drafts.set(JSON.stringify(key.map((column) => draft.get(column))), draft)
  }
  return drafts
}

/** The published answer with the drafts laid over it, or null to leave it as it is. */
export async function layOver(joined: Joined): Promise<string | null> {
  const columnOf = columnsOf(joined.select)
  const answer = rawRows(joined.body)
  if (columnOf === null || answer === null) return null
  const names = keyNames(answer.rows, joined.key, columnOf)
  if (names === null) return null
  const keys = answer.rows.map((row) => keyOf(row, names))
  const drafts = await draftsByKey(joined, keys.filter((key) => key !== null))
  if (drafts === null) return null
  const laid = answer.rows.map((row, at) => layRow(row, drafts.get(JSON.stringify(keys[at])), columnOf))
  return writeRows(laid, answer.single)
}
