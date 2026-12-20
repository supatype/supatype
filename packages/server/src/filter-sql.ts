/**
 * Row filters as SQL: what each of PostgREST's operators means, with every operand bound.
 *
 * The filter methods record what they were asked (`RowFilter` in `@supatype/client`). `or()` takes
 * PostgREST's logic syntax as the caller wrote it, so that grammar is read here too.
 *
 * An operand is bound as text and Postgres reads it as the column's own type, exactly as PostgREST
 * sends it. So `eq("id", 7)` and `eq("id", "7")` mean the same thing over both clients, and a value
 * the column cannot hold is the same refusal.
 */
import type { RowFilter } from "@supatype/client/internal"
import { parseColumnPath, splitTopLevel, type ColumnPath } from "./select-parse.js"
import { Params, RenderError, quoteLiteral } from "./sql.js"

export interface Condition {
  readonly kind: "cond"
  readonly column: string
  readonly operator: string
  readonly operand: string | readonly string[]
  readonly negated: boolean
}

export interface Group {
  readonly kind: "group"
  readonly op: "and" | "or"
  readonly negated: boolean
  readonly items: readonly FilterNode[]
}

export type FilterNode = Condition | Group

const COMPARISONS: Readonly<Record<string, string>> = {
  eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=",
  like: "LIKE", ilike: "ILIKE", match: "~", imatch: "~*",
  cs: "@>", cd: "<@", ov: "&&", sl: "<<", sr: ">>", nxl: "&<", nxr: "&>", adj: "-|-",
  isdistinct: "IS DISTINCT FROM",
}

const TEXT_SEARCH: Readonly<Record<string, string>> = {
  fts: "to_tsquery", plfts: "plainto_tsquery", phfts: "phraseto_tsquery", wfts: "websearch_to_tsquery",
}

const IS_VALUES: Readonly<Record<string, string>> = { null: "NULL", true: "TRUE", false: "FALSE", unknown: "UNKNOWN" }

/** A double-quoted value in a logic list, unquoted. Anything else is taken as written. */
function unquote(value: string): string {
  if (!(value.startsWith('"') && value.endsWith('"') && value.length >= 2)) return value
  return value.slice(1, -1).replace(/\\(.)/g, "$1")
}

/** `(a,"b,c")` as `["a", "b,c"]`. */
function parseList(operand: string): string[] {
  const inner = operand.trim()
  if (!inner.startsWith("(") || !inner.endsWith(")")) throw new RenderError(`"${operand}" is not a list: write it as (a,b)`)
  return splitTopLevel(inner.slice(1, -1)).map(unquote)
}

/** One `column.[not.]operator.value` condition of a logic list. */
function parseCondition(text: string): Condition {
  const first = text.indexOf(".")
  if (first <= 0) throw new RenderError(`"${text}" is not a filter: write it as column.operator.value`)
  const column = text.slice(0, first)
  let rest = text.slice(first + 1)
  const negated = rest.startsWith("not.")
  if (negated) rest = rest.slice("not.".length)
  const dot = rest.indexOf(".")
  if (dot <= 0) throw new RenderError(`"${text}" is missing its operator or value`)
  const operator = rest.slice(0, dot)
  const value = rest.slice(dot + 1)
  return { kind: "cond", column, operator, operand: operator === "in" ? parseList(value) : unquote(value), negated }
}

/** A logic list, the text inside `or(...)`, as a tree. */
export function parseLogic(text: string, op: "and" | "or", negated = false): Group {
  const items = splitTopLevel(text).map((item): FilterNode => {
    const group = /^(not\.)?(and|or)\((.*)\)$/s.exec(item)
    if (group === null) return parseCondition(item)
    return parseLogic(group[3] ?? "", group[2] === "and" ? "and" : "or", group[1] !== undefined)
  })
  if (items.length === 0) throw new RenderError(`an empty ${op}() list`)
  return { kind: "group", op, negated, items }
}

/** What a filter method recorded, as a node of the filter tree. */
export function filterNode(filter: RowFilter): FilterNode {
  if (filter.kind === "logic") return parseLogic(filter.text, "or")
  return { kind: "cond", column: filter.column, operator: filter.operator, operand: filter.operand, negated: filter.negated }
}

/** Renders filters for one table, given how to write one of its columns. */
export type ColumnSql = (column: ColumnPath) => string

function asText(operand: string | readonly string[]): string {
  if (typeof operand !== "string") throw new RenderError("only in takes a list of values")
  return operand
}

function conditionSql(cond: Condition, column: ColumnSql, params: Params): string {
  const target = column(parseColumnPath(cond.column))
  const { operator, operand } = cond
  if (operator === "in") {
    const values = typeof operand === "string" ? parseList(operand) : operand
    return `${target} = ANY(${params.add(values)})`
  }
  if (operator === "is") {
    const value = IS_VALUES[asText(operand).toLowerCase()]
    if (value === undefined) throw new RenderError(`is takes null, true, false or unknown, not "${asText(operand)}"`)
    return `${target} IS ${value}`
  }
  const search = /^(fts|plfts|phfts|wfts)(?:\((\w+)\))?$/.exec(operator)
  if (search !== null) {
    const fn = TEXT_SEARCH[search[1] ?? ""] ?? "to_tsquery"
    const config = search[2] === undefined ? "" : `${quoteLiteral(search[2])}::regconfig, `
    return `${target} @@ ${fn}(${config}${params.add(asText(operand))})`
  }
  const sqlOp = COMPARISONS[operator]
  if (sqlOp === undefined) throw new RenderError(`"${operator}" is not a filter operator`)
  // PostgREST lets `*` stand for `%` in a pattern, since `%` must be escaped in a URL.
  const value = operator === "like" || operator === "ilike" ? asText(operand).replace(/\*/g, "%") : asText(operand)
  return `${target} ${sqlOp} ${params.add(value)}`
}

/** One node as a boolean SQL expression. */
export function filterSql(node: FilterNode, column: ColumnSql, params: Params): string {
  const sql =
    node.kind === "cond"
      ? conditionSql(node, column, params)
      : node.items.map((item) => `(${filterSql(item, column, params)})`).join(node.op === "and" ? " AND " : " OR ")
  return node.negated ? `NOT (${sql})` : sql
}
