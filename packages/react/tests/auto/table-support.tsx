import { vi } from "vitest"
import { act, button, click, settle, showInput, type Answer, type Shown } from "./support.js"
import type { ReactElement } from "react"
import type { ShowOptions } from "./support.js"

/**
 * What the table suites add to the shared `support.tsx`: a server that filters, searches, orders
 * and pages a list of rows, and readers for a table drawn in jsdom. The client, the tokens, the
 * model builders, the stubbed server, the refusal and the clock are the shared ones.
 */

export type Row = Record<string, unknown>

const RESERVED = new Set(["select", "order", "limit", "offset", "or"])

function matchesFilters(row: Row, params: URLSearchParams): boolean {
  for (const [column, expression] of params) {
    if (RESERVED.has(column) || !expression.startsWith("eq.")) continue
    if (String(row[column]) !== expression.slice(3)) return false
  }
  return true
}

/** The rows an `or=(col.ilike."%text%",...)` filter keeps: those with any named column containing the text. */
function matchesSearch(row: Row, or: string | null): boolean {
  if (or === null) return true
  const clauses = Array.from(or.matchAll(/(\w+)\.ilike\."%(.*?)%"/g))
  return clauses.some(([, column, text]) => String(row[column ?? ""] ?? "").toLowerCase().includes((text ?? "").toLowerCase()))
}

function sortRows(rows: Row[], order: string | null): Row[] {
  const keys = (order ?? "").split(",").filter((part) => part !== "").map((part) => part.split("."))
  return [...rows].sort((a, b) => {
    for (const [column = "", direction] of keys) {
      const x = String(a[column] ?? "")
      const y = String(b[column] ?? "")
      if (x !== y) return (x < y ? -1 : 1) * (direction === "desc" ? -1 : 1)
    }
    return 0
  })
}

/** One embedded select, `alias:table!fk(a,b)`: the linked table's rows, joined on the key `fk`, with the columns `a` and `b`. */
export interface Embed {
  alias: string
  table: string
  fk: string
  columns: string[]
}

/** The items of a select, split at the commas that are not inside an embed's brackets. */
function selectItems(select: string): string[] {
  const items: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < select.length; i++) {
    const ch = select[i]
    if (ch === "(") depth++
    else if (ch === ")") depth--
    else if (ch === "," && depth === 0) { items.push(select.slice(start, i)); start = i + 1 }
  }
  return [...items, select.slice(start)].filter((item) => item !== "")
}

function embedOf(item: string): Embed | null {
  const match = /^(\w+):(\w+)!(\w+)\((.*)\)$/.exec(item)
  if (match === null) return null
  const [, alias = "", table = "", fk = "", columns = ""] = match
  return { alias, table, fk, columns: columns.split(",") }
}

/** What a read asks for: its own columns (null for every column) and the embedded selects. */
export function readSelect(url: URL): { columns: string[] | null; embeds: Embed[] } {
  const items = selectItems(url.searchParams.get("select") ?? "*")
  const embeds = items.flatMap((item) => embedOf(item) ?? [])
  const columns = items.filter((item) => embedOf(item) === null)
  return { columns: columns.length === 0 || columns.includes("*") ? null : columns, embeds }
}

/** The columns a read asks for of its own table, or null when it asks for every column. */
export function selectedColumns(url: URL): string[] | null {
  return readSelect(url).columns
}

/** Tables a read can embed rows of, by table name. A linked row is found by its `id`. */
export type Related = Record<string, Row[]>

function embedded(row: Row, embed: Embed, related: Related): Row | null {
  const found = (related[embed.table] ?? []).find((r) => r["id"] === row[embed.fk])
  return found === undefined ? null : Object.fromEntries(embed.columns.map((c) => [c, found[c]]))
}

function only(row: Row, url: URL, related: Related): Row {
  const { columns, embeds } = readSelect(url)
  const own = columns === null ? row : Object.fromEntries(columns.map((c) => [c, row[c]]))
  return { ...own, ...Object.fromEntries(embeds.map((e) => [e.alias, embedded(row, e, related)])) }
}

/** A table that filters, searches, orders and pages `data` the way PostgREST would, and says how many matched. */
export function rowsServer(table: string, data: Row[], related: Related = {}): Answer {
  return ({ url, method }) => {
    if (method !== "GET" || !url.pathname.endsWith(`/rest/v1/${table}`)) return null
    const params = url.searchParams
    const matched = sortRows(data.filter((row) => matchesFilters(row, params) && matchesSearch(row, params.get("or"))), params.get("order"))
    const offset = Number(params.get("offset") ?? 0)
    const limit = Number(params.get("limit") ?? matched.length)
    const page = matched.slice(offset, offset + limit).map((row) => only(row, url, related))
    const range = page.length === 0 ? "*" : `${offset}-${offset + page.length - 1}`
    return Response.json(page, { headers: { "Content-Range": `${range}/${matched.length}` } })
  }
}

/** `ui` shown to a signed-in person over a stubbed server, with the marked default parts, and the requests it sends. */
export async function show(ui: ReactElement, options: ShowOptions = {}): Promise<Shown> {
  return showInput(ui, options)
}

/** Every element `selector` finds under `scope`. */
export function all(scope: ParentNode, selector: string): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(selector))
}

/** The element `selector` finds, or a failure naming it. */
export function must(scope: ParentNode, selector: string): HTMLElement {
  const found = scope.querySelector<HTMLElement>(selector)
  if (found === null) throw new Error(`nothing matches ${selector}`)
  return found
}

/** The text of every column heading, with the sort arrow left off. */
export function headers(scope: ParentNode): string[] {
  return all(scope, "th").map((th) => (th.textContent ?? "").replace(/\s*[↑↓]$/, ""))
}

/** The text of one column of the body, row by row. */
export function bodyColumn(scope: ParentNode, index: number): string[] {
  return all(scope, "tbody tr").map((tr) => tr.children[index]?.textContent ?? "")
}

/** The body rows, in order. */
export function bodyRows(scope: ParentNode): HTMLElement[] {
  return all(scope, "tbody tr")
}

/** The checkbox inputs under `scope`, in order. */
export function checkboxes(scope: ParentNode): HTMLInputElement[] {
  return all(scope, "input[type=checkbox]").filter((el): el is HTMLInputElement => el instanceof HTMLInputElement)
}

/** The row boxes (not the header one), in order. */
export function rowBoxes(scope: ParentNode): HTMLInputElement[] {
  return checkboxes(scope).filter((box) => box.getAttribute("aria-label") === "Select row")
}

/** The pager under a table, or null when there is none. */
export function navigation(scope: ParentNode): HTMLElement | null {
  return scope.querySelector<HTMLElement>("[role=navigation]")
}

/** The message that says why a read or an action failed, or null. */
export function alertText(scope: ParentNode): string | null {
  return scope.querySelector("[role=alert]")?.textContent ?? null
}

/** The message that stands in place of rows, or null. */
export function statusText(scope: ParentNode): string | null {
  return scope.querySelector("[role=status]")?.textContent ?? null
}

/** The search box. */
export function searchBox(scope: ParentNode): HTMLInputElement {
  const found = must(scope, "input[type=search]")
  if (!(found instanceof HTMLInputElement)) throw new Error("the search box is not an input")
  return found
}

/** The select that filters, in order of appearance. */
export function filterSelects(scope: ParentNode): HTMLSelectElement[] {
  return all(scope, "select").filter((el): el is HTMLSelectElement => el instanceof HTMLSelectElement)
}

/** Picks `value` in a select, as the browser reports a choice. */
export async function pick(select: HTMLSelectElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set
  await act(() => { setter?.call(select, value); select.dispatchEvent(new Event("change", { bubbles: true })) })
  await settle()
}

/** Presses the button named `name` under `scope`. */
export async function pressNamed(scope: ParentNode, name: string): Promise<void> {
  await click(button(scope, name))
}

/** The text of a button's aria-sort owner: the `aria-sort` of each heading, undefined where it has none. */
export function sortMarks(scope: ParentNode): (string | undefined)[] {
  return all(scope, "th").map((th) => th.getAttribute("aria-sort") ?? undefined)
}

/** Moves the virtual clock on by exactly `ms`, once, then lets the reads it starts land. */
export async function elapse(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  await settle()
}
