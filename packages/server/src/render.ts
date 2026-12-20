/**
 * A query description as one SQL statement whose answer is the JSON PostgREST would have sent.
 *
 * Postgres builds the JSON (`json_agg` over the rows, `row_to_json` for a to-one embed), the way
 * PostgREST builds it, and the statement returns it as one `text` value. So the driver never parses
 * a column, and the client reads the text with the same exact-value parser it uses for a REST body:
 * a `bigint`, a `numeric`, a timestamp and the rest come back exactly as they do over REST.
 */
import { stringifyWithBigInts, type RowFilter } from "@supatype/client/internal"
import { filterNode, filterSql, type FilterNode } from "./filter-sql.js"
import { resolveEmbed, type Embed, type SchemaFacts } from "./relations.js"
import { outputName, parseSelect, type ColumnPath, type SelectField } from "./select-parse.js"
import { Params, RenderError, qualified, quoteIdent, quoteLiteral, type Statement } from "./sql.js"

export interface OrderTerm {
  readonly column: string
  readonly ascending: boolean
  readonly nullsFirst: boolean
}

/** What a read asks for, as the builder recorded it. */
export interface ReadSpec {
  readonly table: string
  readonly select: string
  readonly filters: readonly RowFilter[]
  readonly order: readonly OrderTerm[]
  readonly limit: number | undefined
  readonly offset: number | undefined
}

/** What a write asks for. `select` is undefined when the caller did not ask for the rows back. */
export type WriteSpec =
  | { readonly kind: "insert"; readonly table: string; readonly rows: readonly Record<string, unknown>[]; readonly onConflict: readonly string[] | null; readonly select: string | undefined }
  | { readonly kind: "update"; readonly table: string; readonly values: Record<string, unknown>; readonly filters: readonly RowFilter[]; readonly select: string | undefined }
  | { readonly kind: "delete"; readonly table: string; readonly filters: readonly RowFilter[]; readonly select: string | undefined }

/** Everything one statement's rendering shares. */
interface Scope {
  readonly facts: SchemaFacts
  readonly schema: string
  readonly params: Params
  next: number
}

function nextAlias(scope: Scope, prefix: string): string {
  scope.next++
  return `${prefix}${scope.next}`
}

/** A JSON key as PostgREST writes it: a whole number indexes an array, anything else names a key. */
function jsonKey(key: string): string {
  return /^-?\d+$/.test(key) ? key : quoteLiteral(key)
}

function columnSql(alias: string, column: ColumnPath): string {
  if (column.name.includes(".")) throw new RenderError(`"${column.name}" names an embedded relation this query does not select`)
  const base = `${alias}.${quoteIdent(column.name)}`
  return column.path.reduce((sql, step) => `${sql}${step.arrow}${jsonKey(step.key)}`, base)
}

/** The filters naming `prefix.` columns, with the prefix taken off: they filter that embed's rows. */
function filtersUnder(filters: readonly FilterNode[], names: readonly string[]): FilterNode[] {
  const found: FilterNode[] = []
  for (const node of filters) {
    if (node.kind !== "cond") continue
    const name = names.find((candidate) => node.column.startsWith(`${candidate}.`))
    if (name !== undefined) found.push({ ...node, column: node.column.slice(name.length + 1) })
  }
  return found
}

/** The filters that name this level's own columns rather than an embed's, which `filtersUnder` hands down. */
function ownFilters(filters: readonly FilterNode[], embedNames: readonly string[]): FilterNode[] {
  return filters.filter((node) => node.kind !== "cond" || !embedNames.some((name) => node.column.startsWith(`${name}.`)))
}

/** The names a filter can give this level's embeds by: each one's output name and its relation name. */
function embedNamesOf(fields: readonly SelectField[]): string[] {
  return fields.flatMap((field) => (field.kind === "embed" ? [outputName(field), field.name] : []))
}

function joinCondition(scope: Scope, embed: Embed, parent: string, child: string): string {
  const pairs = (left: string, leftCols: readonly string[], right: string, rightCols: readonly string[]): string =>
    leftCols.map((column, i) => `${left}.${quoteIdent(column)} = ${right}.${quoteIdent(rightCols[i] ?? "")}`).join(" AND ")
  if (embed.kind === "junction") {
    const j = nextAlias(scope, "j")
    const toTarget = pairs(j, embed.toTarget.columns, child, embed.toTarget.refColumns)
    const toParent = pairs(j, embed.toParent.columns, parent, embed.toParent.refColumns)
    return `EXISTS (SELECT 1 FROM ${qualified(scope.schema, embed.junction)} ${j} WHERE ${toTarget} AND ${toParent})`
  }
  return embed.forward
    ? pairs(child, embed.fk.refColumns, parent, embed.fk.columns)
    : pairs(child, embed.fk.columns, parent, embed.fk.refColumns)
}

interface Level {
  readonly source: string
  readonly table: string
  readonly alias: string
  readonly fields: readonly SelectField[]
  readonly filters: readonly FilterNode[]
  readonly where: readonly string[]
  readonly tail: string
}

/** One embed as a lateral join, and the select item that reads it. */
function embedSql(scope: Scope, level: Level, field: Extract<SelectField, { kind: "embed" }>): { item: string; join: string } {
  const embed = resolveEmbed(scope.facts, level.table, field.name, field.hint)
  const child = nextAlias(scope, "t")
  const out = outputName(field)
  const rows = levelSql(scope, {
    source: qualified(scope.schema, embed.table),
    table: embed.table,
    alias: child,
    fields: field.fields,
    filters: filtersUnder(level.filters, [out, field.name]),
    where: [joinCondition(scope, embed, level.alias, child)],
    tail: "",
  })
  const e = nextAlias(scope, "e")
  const one = embed.kind === "one"
  const value = one ? `row_to_json(${e}_r)` : `coalesce(json_agg(${e}_r), '[]')`
  const kept = one ? `${e}.v IS NOT NULL` : `json_array_length(${e}.v) > 0`
  const join = `${field.inner ? "INNER" : "LEFT"} JOIN LATERAL (SELECT ${value} AS v FROM (${rows}) ${e}_r) ${e} ON ${field.inner ? kept : "TRUE"}`
  return { item: `${e}.v AS ${quoteIdent(out)}`, join }
}

function itemSql(alias: string, field: Exclude<SelectField, { kind: "star" | "embed" }>): string {
  const value = columnSql(alias, field)
  const cast = field.cast === undefined ? value : `CAST(${value} AS ${field.cast})`
  return `${cast} AS ${quoteIdent(outputName(field))}`
}

/** The rows of one level, with its embeds joined in. */
function levelSql(scope: Scope, level: Level): string {
  const items: string[] = []
  const joins: string[] = []
  for (const field of level.fields) {
    if (field.kind === "star") items.push(`${level.alias}.*`)
    else if (field.kind === "column") items.push(itemSql(level.alias, field))
    else {
      const embed = embedSql(scope, level, field)
      items.push(embed.item)
      joins.push(embed.join)
    }
  }
  const column = (path: ColumnPath): string => columnSql(level.alias, path)
  const own = ownFilters(level.filters, embedNamesOf(level.fields))
  const where = [...level.where, ...own.map((node) => `(${filterSql(node, column, scope.params)})`)]
  const whereSql = where.length > 0 ? ` WHERE ${where.join(" AND ")}` : ""
  return `SELECT ${items.join(", ")} FROM ${level.source} ${level.alias} ${joins.join(" ")}${whereSql}${level.tail}`
}

function orderSql(alias: string, order: readonly OrderTerm[]): string {
  if (order.length === 0) return ""
  const terms = order.map((term) => {
    const target = columnSql(alias, { name: term.column, path: [] })
    return `${target} ${term.ascending ? "ASC" : "DESC"} NULLS ${term.nullsFirst ? "FIRST" : "LAST"}`
  })
  return ` ORDER BY ${terms.join(", ")}`
}

function pageSql(params: Params, limit: number | undefined, offset: number | undefined): string {
  return `${limit === undefined ? "" : ` LIMIT ${params.add(limit)}`}${offset === undefined ? "" : ` OFFSET ${params.add(offset)}`}`
}

const AS_BODY = (rows: string): string => `SELECT coalesce(json_agg(_r), '[]')::text AS body FROM (${rows}) _r`

function scopeFor(facts: SchemaFacts, schema: string): Scope {
  return { facts, schema, params: new Params(), next: 0 }
}

/** A read's rows as SQL. `paged` adds its order and page, which a count leaves out. */
function readRows(scope: Scope, spec: ReadSpec, paged: boolean): string {
  const alias = nextAlias(scope, "t")
  return levelSql(scope, {
    source: qualified(scope.schema, spec.table),
    table: spec.table,
    alias,
    fields: parseSelect(spec.select),
    filters: spec.filters.map(filterNode),
    where: [],
    tail: paged ? `${orderSql(alias, spec.order)}${pageSql(scope.params, spec.limit, spec.offset)}` : "",
  })
}

/** A read as one statement answering `body`, the rows as JSON text. */
export function renderRead(facts: SchemaFacts, schema: string, spec: ReadSpec): Statement {
  const scope = scopeFor(facts, schema)
  return { text: AS_BODY(readRows(scope, spec, true)), values: scope.params.values }
}

/** How many rows a read matches, ignoring its order and page, as one statement answering `n`. */
export function renderCount(facts: SchemaFacts, schema: string, spec: ReadSpec): Statement {
  const scope = scopeFor(facts, schema)
  return { text: `SELECT count(*)::text AS n FROM (${readRows(scope, spec, false)}) _c`, values: scope.params.values }
}

function columnList(columns: readonly string[]): string {
  return columns.map(quoteIdent).join(", ")
}

function conflictSql(scope: Scope, table: string, columns: readonly string[], onConflict: readonly string[] | null): string {
  if (onConflict === null) return ""
  const target = onConflict.length > 0 ? onConflict : scope.facts.primaryKeys.get(table)
  if (target === undefined || target.length === 0) throw new RenderError(`${table} has no primary key to resolve an upsert on: pass onConflict`)
  const updated = columns.filter((column) => !target.includes(column))
  const set = (updated.length > 0 ? updated : target).map((column) => `${quoteIdent(column)} = EXCLUDED.${quoteIdent(column)}`)
  return ` ON CONFLICT (${columnList(target)}) DO UPDATE SET ${set.join(", ")}`
}

/** The write itself, ending in `RETURNING` when the rows are wanted. */
function writeCore(scope: Scope, spec: WriteSpec, returning: string): string {
  const target = qualified(scope.schema, spec.table)
  if (spec.kind === "insert") {
    // Every row names the same columns, which the builder checks before rendering.
    const columns = Object.keys(spec.rows[0] ?? {})
    const list = columnList(columns)
    const source = `SELECT ${list} FROM json_populate_recordset(NULL::${target}, ${scope.params.add(stringifyWithBigInts(spec.rows))}::json)`
    return `INSERT INTO ${target} AS t0 (${list}) ${source}${conflictSql(scope, spec.table, columns, spec.onConflict)}${returning}`
  }
  const column = (path: ColumnPath): string => columnSql("t0", path)
  const filters = spec.filters.map(filterNode).map((node) => `(${filterSql(node, column, scope.params)})`)
  const where = filters.length > 0 ? ` WHERE ${filters.join(" AND ")}` : ""
  if (spec.kind === "delete") return `DELETE FROM ${target} AS t0${where}${returning}`
  const list = columnList(Object.keys(spec.values))
  const values = `(SELECT ${list} FROM json_populate_record(NULL::${target}, ${scope.params.add(stringifyWithBigInts(spec.values))}::json))`
  return `UPDATE ${target} AS t0 SET (${list}) = ${values}${where}${returning}`
}

/** A write as one statement, answering `body` when it asked for its rows back. */
export function renderWrite(facts: SchemaFacts, schema: string, spec: WriteSpec): Statement {
  const scope = scopeFor(facts, schema)
  if (spec.select === undefined) return { text: writeCore(scope, spec, ""), values: scope.params.values }
  const core = writeCore(scope, spec, " RETURNING t0.*")
  const rows = levelSql(scope, {
    source: "written",
    table: spec.table,
    alias: nextAlias(scope, "t"),
    fields: parseSelect(spec.select),
    filters: [],
    where: [],
    tail: "",
  })
  return { text: `WITH written AS (${core}) ${AS_BODY(rows)}`, values: scope.params.values }
}
