/**
 * Reading a response body without losing the columns a double cannot hold.
 *
 * Joins the two halves: the registry says which columns are exact-value kinds, `exact-values` keeps
 * their digits intact across the parse. Kept apart from both so neither has to know about the
 * other, and so the decision about what to do when the kinds are unknown lives in one place.
 */
import {
  coerceExactKinds,
  findLossyNumbers,
  quoteExactNumbers,
  isLossy,
  markNumbersAt,
  quoteExactNumbersAt,
  type ExactFields,
  type NumberPlace,
  type RowPlace,
} from "./exact-values.js"
import { fieldKindsAreRegistered, registeredChildTable, registeredFieldsFor } from "./field-kinds-registry.js"
import { isJsonObject } from "./json.js"
import { GENERATED_CLIENT_IMPORT } from "./generated-client.js"

/**
 * Either the parsed rows, or the reason they could not be read without corrupting something.
 *
 * A result rather than an exception, because every other failure in this client is reported
 * through `QueryResult.error` and a lone throw from the parse path would be the odd one out.
 */
export type ExactParse =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly message: string; readonly columns: readonly string[] }

/** The table a PostgREST path names, for looking its columns up. */
export function tableFromPath(path: string): string {
  const withoutPrefix = path.replace(/^\/rest\/v1\//, "")
  const [table] = withoutPrefix.split("?")
  return table ?? withoutPrefix
}

/**
 * Parse a response body, keeping exact-value columns exact.
 *
 * When a numeric literal would lose its value and the column is not one the generated code
 * described, this reports a failure rather than returning a wrong number. There is deliberately no
 * fallback to asking the database: reconstructing the answer always succeeds, which would make a
 * project that never generated indistinguishable from one that did.
 */
export function parseRowsExactly(body: string, table: string): ExactParse {
  const fields: ExactFields = registeredFieldsFor(table)
  const rewritten = quoteExactNumbers(body, fields)

  // Anything still lossy is a column nothing described: the known ones are strings by now.
  const stranded = findLossyNumbers(rewritten)
  if (stranded.length === 0) {
    return { ok: true, value: coerceExactKinds(JSON.parse(rewritten), fields) }
  }

  return { ok: false, columns: stranded, message: describe(table, stranded) }
}

const ROW_LISTS: readonly string[] = ["created", "updated", "deleted"]

/** The columns of the row at a place in a nested answer: the parent's `record`, or a row of one relation's list. */
function nestedFieldsAt(table: string, row: RowPlace): ExactFields {
  const [first, relation, list] = row.path
  if (row.depth === 2 && row.path.length === 1 && first === "record") return registeredFieldsFor(table)
  const isRelationRow = row.depth === 5 && row.path.length === 3 && first === "children" && list !== undefined && ROW_LISTS.includes(list)
  if (!isRelationRow || relation === undefined) return {}
  const child = registeredChildTable(table, relation)
  return child === undefined ? {} : registeredFieldsFor(child)
}

/** A nested answer with each row's exact columns converted, as the table it belongs to registered them. */
function coerceNested(value: unknown, table: string): unknown {
  if (!isJsonObject(value)) return value
  const record = coerceExactKinds(value["record"], registeredFieldsFor(table))
  const children = value["children"]
  if (!isJsonObject(children)) return { ...value, record }
  const fields = (relation: string): ExactFields => registeredFieldsFor(registeredChildTable(table, relation) ?? "")
  const coerced = Object.entries(children).map(([relation, lists]): [string, unknown] => [relation, coerceLists(lists, fields(relation))])
  return { ...value, record, children: Object.fromEntries(coerced) }
}

function coerceLists(lists: unknown, fields: ExactFields): unknown {
  if (!isJsonObject(lists)) return lists
  return Object.fromEntries(Object.entries(lists).map(([list, rows]) => [list, ROW_LISTS.includes(list) ? coerceExactKinds(rows, fields) : rows]))
}

/**
 * Parse the answer of a nested write, keeping exact-value columns exact in the parent's `record`
 * and in each relation's rows, as {@link parseRowsExactly} does for a read. A relation's rows are
 * read as the table generated code registered for it; one it did not register is read as it comes,
 * and a number that would lose its digits there is reported rather than rounded.
 */
export function parseNestedExactly(body: string, table: string): ExactParse {
  const rewritten = quoteExactNumbersAt(body, (row) => nestedFieldsAt(table, row))
  const stranded = findLossyNumbers(rewritten)
  if (stranded.length > 0) return { ok: false, columns: stranded, message: describe(table, stranded) }
  return { ok: true, value: coerceNested(JSON.parse(rewritten), table) }
}

// ─── A record's versions ──────────────────────────────────────────────────────

const FROM_AND_TO: readonly string[] = ["from", "to"]

/** The table a relation of `table` keeps its rows in, as the generated client registered it, or none. */
function relationFields(table: string, relation: string | undefined): ExactFields {
  const child = relation === undefined ? undefined : registeredChildTable(table, relation)
  return child === undefined ? {} : registeredFieldsFor(child)
}

/** The columns of the row at a place in a `get_version` answer: the record's `data`, or a row of a relation. */
function versionRowFields(table: string, row: RowPlace): ExactFields {
  const [first, relation] = row.path
  if (first === "data" && row.depth === 2 && row.path.length === 1) return registeredFieldsFor(table)
  // A has-many's row is one deeper than a has-one's.
  const isRelationRow = first === "children" && row.path.length === 2 && (row.depth === 3 || row.depth === 4)
  return isRelationRow ? relationFields(table, relation) : {}
}

/** The columns of the row at a place in a `diff_versions` answer: a row added or removed, or the key of one changed. */
function diffRowFields(table: string, row: RowPlace): ExactFields {
  const [first, relation, list, key] = row.path
  if (first !== "children") return {}
  const isRow = row.path.length === 3 && row.depth === 5 && (list === "added" || list === "removed")
  const isKey = row.path.length === 4 && row.depth === 6 && list === "changed" && key === "key"
  return isRow || isKey ? relationFields(table, relation) : {}
}

/** Whether a literal is the `from` or `to` of one column's change: in `fields`, or in a changed row's `fields`. */
function isChangedValue(place: NumberPlace): boolean {
  if (!FROM_AND_TO.includes(place.key)) return false
  const [first, , list, last] = place.path
  const ofRecord = place.path.length === 1 && first === "fields" && place.depth === 3
  const ofRelation = place.path.length === 4 && first === "children" && list === "changed" && last === "fields" && place.depth === 7
  return ofRecord || ofRelation
}

/** One value of a change, from the text a marker stood in front of: exact for an exact column, a number for any other. */
function changedValue(value: unknown, marker: string, kind: ExactFields[string] | undefined, lossy: string[], field: string): unknown {
  if (typeof value !== "string" || !value.startsWith(marker)) return value
  const literal = value.slice(marker.length)
  if (kind === "bigint") return BigInt(literal)
  if (kind === "numeric") return literal
  if (isLossy(literal)) lossy.push(field)
  return Number(literal)
}

/** A list of `{ field, from, to }` with each value read as its column's kind says. */
function readChanges(changes: unknown, fields: ExactFields, read: { marker: string; lossy: string[] }): unknown {
  if (!Array.isArray(changes)) return changes
  return changes.map((change) => {
    if (!isJsonObject(change) || typeof change["field"] !== "string") return change
    const field = change["field"]
    const value = (side: unknown): unknown => changedValue(side, read.marker, fields[field], read.lossy, field)
    return { ...change, from: value(change["from"]), to: value(change["to"]) }
  })
}

/** One relation of a diff: rows added, removed and changed, each as the child table's kinds say. */
function readRelationChanges(changes: unknown, fields: ExactFields, read: { marker: string; lossy: string[] }): unknown {
  if (!isJsonObject(changes)) return changes
  const changed = Array.isArray(changes["changed"]) ? changes["changed"].map((row) => {
    if (!isJsonObject(row)) return row
    return { ...row, key: coerceExactKinds(row["key"], fields), fields: readChanges(row["fields"], fields, read) }
  }) : changes["changed"]
  return { ...changes, added: coerceExactKinds(changes["added"], fields), removed: coerceExactKinds(changes["removed"], fields), changed }
}

function readDiff(value: unknown, table: string, read: { marker: string; lossy: string[] }): unknown {
  if (!isJsonObject(value)) return value
  const children = isJsonObject(value["children"]) ? value["children"] : {}
  const relations = Object.entries(children).map(([relation, changes]): [string, unknown] => [relation, readRelationChanges(changes, relationFields(table, relation), read)])
  return { ...value, fields: readChanges(value["fields"], registeredFieldsFor(table), read), children: Object.fromEntries(relations) }
}

function readVersion(value: unknown, table: string): unknown {
  if (!isJsonObject(value)) return value
  const children = isJsonObject(value["children"]) ? value["children"] : {}
  const relations = Object.entries(children).map(([relation, rows]): [string, unknown] => [relation, coerceExactKinds(rows, relationFields(table, relation))])
  return { ...value, data: coerceExactKinds(value["data"], registeredFieldsFor(table)), children: Object.fromEntries(relations) }
}

/**
 * Parse the answer of `get_version` or `diff_versions`, keeping exact-value columns exact in the
 * record's `data`, in each relation's rows and, for a diff, in the values a column had in each
 * version, as {@link parseRowsExactly} does for a read. A diff's value belongs to the column its
 * sibling `field` names, which a jsonb answer writes after it, so each is marked in the text and
 * read once the whole change is parsed. A number that would lose its digits in a column nothing
 * described is reported rather than rounded.
 */
export function parseVersionExactly(body: string, table: string, answer: "get" | "diff"): ExactParse {
  const rowsAt = (row: RowPlace): ExactFields => (answer === "get" ? versionRowFields(table, row) : diffRowFields(table, row))
  const marker = `exact-${Math.random().toString(36).slice(2)}:`
  const quoted = quoteExactNumbersAt(body, rowsAt)
  const marked = answer === "diff" ? markNumbersAt(quoted, marker, isChangedValue) : quoted
  const stranded = findLossyNumbers(marked)
  if (stranded.length > 0) return { ok: false, columns: stranded, message: describe(table, stranded) }
  const lossy: string[] = []
  const value = answer === "get" ? readVersion(JSON.parse(marked), table) : readDiff(JSON.parse(marked), table, { marker, lossy })
  if (lossy.length > 0) return { ok: false, columns: lossy, message: describe(table, lossy) }
  return { ok: true, value }
}

function describe(table: string, columns: readonly string[]): string {
  const named = columns.join(", ")
  const which = columns.length === 1 ? "column" : "columns"

  if (!fieldKindsAreRegistered()) {
    return (
      `The ${which} ${named} on ${table} returned a value that JavaScript cannot hold exactly, and ` +
      `this project's generated types have not been loaded, so Supatype does not know which ` +
      `columns to keep exact. Run \`supatype push\` and import the client from the generated file:` +
      `\n\n  import { createClient } from "${GENERATED_CLIENT_IMPORT}"\n\n` +
      `Reading it as a number would have silently changed the value, so it has not guessed.`
    )
  }

  return (
    `The ${which} ${named} on ${table} returned a value that JavaScript cannot hold exactly, and ` +
    `the generated types do not describe it as one Supatype knows how to keep exact, so it has ` +
    `not guessed. The usual cause is an embedded resource: a column reached through an embed is ` +
    `left alone, because the select that produced it is not parsed here. Selecting it directly ` +
    `rather than through an embed returns it exactly. If the column is new, \`supatype push\` ` +
    `regenerates the types.`
  )
}
