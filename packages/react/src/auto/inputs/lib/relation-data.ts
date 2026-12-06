import type { AnyDatabase, SupatypeClient } from "@supatype/client"
import type { ModelDetails } from "@supatype/common/model-details"
import { containsPattern } from "./search-pattern.js"
import { readRows } from "./read-rows.js"

/** The client the relation input reads through: the signed-in person's, with any table by name. */
export type RelationClient = SupatypeClient<AnyDatabase>

/** How a linked record reads in the picker and on a chip. */
export interface RelationDisplay {
  label: string
  sublabel?: string
  initials: string
}

/** One record the picker offers. */
export interface RelationOption extends RelationDisplay {
  id: string
}

/** The words a target uses for the people who sign in, which have no table the app can read. */
export const SYSTEM_AUTH_USER = "supatype:user"

/** True when the field links to a person who signs in, whose records the app cannot list. */
export function inferAuthUserRelation(rawTarget: string, fieldName: string, label: string): boolean {
  if (rawTarget === SYSTEM_AUTH_USER) return true
  if (fieldName === "authUser" || fieldName === "auth_user_id") return true
  return label.trim().toLowerCase() === "auth user"
}

export function initialsFromLabel(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean)
  const first = parts[0]?.[0]
  const second = parts[1]?.[0]
  if (first !== undefined && second !== undefined) return (first + second).toUpperCase()
  return label.slice(0, 2).toUpperCase() || "?"
}

export function truncateId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 8)}…` : id
}

/** Where the picker reads its records: the table, the column it shows, the key, and the order. */
export interface RecordSource {
  table: string
  displayField: string
  idKey: string
  orderKey: string
  /** The columns the picker reads, or undefined to read every column when the table's are not known. */
  columns?: string[] | undefined
}

/** The columns a picker shows of `model`: its key, and the label column and the ones a label falls back to, where the model has them. */
export function shownColumns(model: ModelDetails, displayField: string, key: string): string[] {
  const has = (column: string): boolean => model.fields.some((f) => f.name === column)
  return [key, ...[displayField, "name", "title", "email"].filter((c) => c !== key && has(c))].filter((c, i, all) => all.indexOf(c) === i)
}

/** The `select` list for a source: its columns, or `*` when they are not known. */
function selectOf(source: RecordSource): string {
  return source.columns === undefined ? "*" : source.columns.join(",")
}

/** Options per page of the picker. */
export const RELATION_PAGE_SIZE = 30

/** One page of options, whether the server holds more after it, and why none came when none did. */
export interface OptionPage {
  items: RelationOption[]
  more: boolean
  error: string | null
}

export function rowToOption(row: Record<string, unknown>, source: Pick<RecordSource, "displayField" | "idKey">): RelationOption {
  const firstKey = Object.keys(row)[0]
  const id = String(row[source.idKey] ?? row["id"] ?? (firstKey === undefined ? "" : row[firstKey]) ?? "")
  const label = String(row[source.displayField] ?? row["name"] ?? row["title"] ?? row["email"] ?? id)
  return { id, label, initials: initialsFromLabel(label) }
}

/** Rows of `source.table` whose display field holds `term`, a page at a time as the signed-in person. */
export async function recordOptions(client: RelationClient, source: RecordSource, term: string, page: number): Promise<OptionPage> {
  const from = page * RELATION_PAGE_SIZE
  let query = client.from(source.table).select(selectOf(source)).order(source.orderKey).range(from, from + RELATION_PAGE_SIZE - 1)
  if (term) query = query.ilike(source.displayField, containsPattern(term))
  const { rows, error } = await readRows(query)
  const items = rows.map((row) => rowToOption(row, source))
  return { items, more: items.length === RELATION_PAGE_SIZE, error }
}

/** The labels of picked records the picker has not listed yet, read by key. A refusal gives none. */
export async function resolveDisplays(client: RelationClient, source: RecordSource, ids: string[]): Promise<Record<string, RelationDisplay>> {
  const { rows } = await readRows(client.from(source.table).select(selectOf(source)).in(source.idKey, ids))
  const entries: Record<string, RelationDisplay> = {}
  for (const row of rows) {
    const { id, label, initials } = rowToOption(row, source)
    entries[id] = { label, initials }
  }
  return entries
}

/** The record with key `recordId`, or why it could not be read. */
export async function readRecord(client: RelationClient, table: string, key: { column: string; value: string }): Promise<{ record: Record<string, unknown> | null; error: string | null }> {
  const { rows, error } = await readRows(client.from(table).select("*").eq(key.column, key.value).limit(1))
  return { record: rows[0] ?? null, error }
}
