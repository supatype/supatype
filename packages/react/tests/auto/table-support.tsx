import React, { type ReactElement } from "react"
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer"
import { afterEach, beforeEach, vi } from "vitest"
import type { ModelDetailsDocument } from "@supatype/common/model-details"
import { SupatypeProvider } from "../../src/context.js"
import { AutoPartsProvider, type AutoParts } from "../../src/auto/parts.js"
import { testClient, testModels, stubServer, type Answer, type Sent } from "./support.js"

/**
 * What the table suites add to the shared `support.tsx`: a server that filters, orders and pages
 * a list of rows, and a tree drawn with `react-test-renderer` that a test reads and presses. The
 * client, the tokens, the model builders, the stubbed server and the refusal are the shared ones.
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

/** A table that filters, searches, orders and pages `data` the way PostgREST would, and says how many matched. */
export function rowsServer(table: string, data: Row[]): Answer {
  return ({ url, method }) => {
    if (method !== "GET" || !url.pathname.endsWith(`/rest/v1/${table}`)) return null
    const params = url.searchParams
    const matched = sortRows(data.filter((row) => matchesFilters(row, params) && matchesSearch(row, params.get("or"))), params.get("order"))
    const offset = Number(params.get("offset") ?? 0)
    const limit = Number(params.get("limit") ?? matched.length)
    const page = matched.slice(offset, offset + limit)
    const range = page.length === 0 ? "*" : `${offset}-${offset + page.length - 1}`
    return Response.json(page, { headers: { "Content-Range": `${range}/${matched.length}` } })
  }
}


/** Lets the requests in flight answer and the renders they cause land, with no timers. */
export async function flush(turns = 8): Promise<void> {
  for (let i = 0; i < turns; i++) await act(async () => { await Promise.resolve() })
}

export interface ShowOptions {
  models?: ModelDetailsDocument
  token?: string
  rules?: Answer[]
  /** Parts to draw with in place of the defaults. */
  parts?: Partial<AutoParts>
}

export interface Shown {
  tree: ReactTestRenderer
  sent: Sent[]
}

const trees: ReactTestRenderer[] = []

/**
 * Runs each of the file's tests on the virtual clock, so a debounce waits for `advance` and not
 * for real time, and unmounts what it showed and puts back what it stubbed after.
 */
export function isolateEachTable(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  })
  afterEach(async () => {
    for (const tree of trees.splice(0)) await act(async () => { tree.unmount() })
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
}

/** Moves the virtual clock on by `ms`, inside act, so a debounce ends and the read it starts lands. */
export async function advance(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  await flush()
}

/** `ui` shown to a signed-in person over a stubbed server, and the requests it sends. */
export async function show(ui: ReactElement, options: ShowOptions = {}): Promise<Shown> {
  const sent = stubServer(...(options.rules ?? []))
  const drawn = options.parts === undefined ? ui : <AutoPartsProvider parts={options.parts}>{ui}</AutoPartsProvider>
  let tree: ReactTestRenderer | null = null
  await act(async () => {
    tree = create(
      <SupatypeProvider client={testClient(options.token)} models={options.models ?? testModels()}>{drawn}</SupatypeProvider>,
    )
  })
  if (tree === null) throw new Error("nothing was rendered")
  trees.push(tree)
  await flush()
  return { tree, sent }
}

/** Every host element of `type` (a tag name) under `scope`. */
export function hosts(scope: ReactTestRenderer | ReactTestInstance, type: string): ReactTestInstance[] {
  const root = "root" in scope ? scope.root : scope
  return root.findAll((node) => node.type === type)
}

/** The text under an element, as a reader would read it. */
export function textOf(node: ReactTestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("")
}

function handler(el: ReactTestInstance, name: string): (...args: unknown[]) => unknown {
  const fn: unknown = el.props[name]
  if (typeof fn !== "function") throw new Error(`<${String(el.type)}> has no ${name}`)
  return (...args) => {
    const result: unknown = Reflect.apply(fn, undefined, args)
    return result
  }
}

/** The root element of a shown tree: the first thing the component under test drew. */
export function rootElement(tree: ReactTestRenderer): ReactTestInstance {
  const first = tree.root.children[0]
  if (first === undefined || typeof first === "string") throw new Error("nothing was drawn")
  return first
}

/** The pager under a table, or undefined when there is none. */
export function navigation(tree: ReactTestRenderer): ReactTestInstance | undefined {
  return hosts(tree, "div").find((d) => d.props["role"] === "navigation")
}

/** The checkbox inputs under a tree, in order. */
export function checkboxes(tree: ReactTestRenderer): ReactTestInstance[] {
  return hosts(tree, "input").filter((i) => i.props["type"] === "checkbox")
}

/** The first host button whose text, or aria-label, reads exactly `name`. */
export function buttonNamed(scope: ReactTestRenderer | ReactTestInstance, name: string): ReactTestInstance {
  const found = hosts(scope, "button").find((b) => textOf(b).trim() === name || b.props["aria-label"] === name)
  if (found === undefined) throw new Error(`no "${name}" button`)
  return found
}

export async function press(el: ReactTestInstance): Promise<void> {
  await act(async () => { handler(el, "onClick")({ stopPropagation: () => undefined }) })
  await flush()
}

/** Types `text` into an input as React hears typing. */
export async function typeInto(el: ReactTestInstance, text: string): Promise<void> {
  await act(async () => { handler(el, "onChange")({ target: { value: text } }) })
  await flush()
}

/** Ticks or unticks a checkbox. */
export async function tick(el: ReactTestInstance, checked: boolean): Promise<void> {
  await act(async () => { handler(el, "onChange")({ target: { checked } }) })
  await flush()
}

/** The values of one column in the table body, row by row. */
export function bodyColumn(tree: ReactTestRenderer, index: number): string[] {
  const body = hosts(tree, "tbody")[0]
  if (body === undefined) return []
  return hosts(body, "tr").map((tr) => textOf(hosts(tr, "td")[index] ?? tr))
}
