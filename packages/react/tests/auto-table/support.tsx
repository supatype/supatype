import React, { type ReactElement } from "react"
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer"
import { vi } from "vitest"
import { createClient, type AnyClient, type AnyDatabase, type Session } from "@supatype/client"
import type { ModelDetails, ModelDetailsDocument, ModelFieldDetails } from "@supatype/common/model-details"
import { SupatypeProvider } from "../../src/context.js"
import { TablePartsProvider, type TableParts } from "../../src/auto/table/parts.js"

/** Builders the table suites share, so a test states only what it is about. */

export const API_URL = "http://localhost:8000"

function sessionFor(token: string): Session {
  return {
    accessToken: token,
    tokenType: "bearer",
    expiresIn: 3600,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    refreshToken: "",
    user: { id: "test-user", appMetadata: {}, userMetadata: {}, createdAt: "", updatedAt: "" },
  }
}

/** A token shaped like the ones the auth server issues: without a role in its payload the client sends the anon key instead. */
function tokenFor(claims: Record<string, string>): string {
  const part = (value: object): string => btoa(JSON.stringify(value)).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_")
  return `${part({ alg: "HS256", typ: "JWT" })}.${part(claims)}.signature`
}

/** The token the signed-in person in these tests carries. */
export const USER_TOKEN = tokenFor({ role: "authenticated", sub: "test-user" })

/** A real client for `API_URL`, signed in with `token`. Nothing is read or sent on creation. */
export function testClient(token: string = USER_TOKEN): AnyClient {
  return createClient<AnyDatabase>({
    url: API_URL,
    anonKey: "anon-key",
    retry: false,
    initialSession: sessionFor(token),
    auth: { persistSession: false, detectSessionInUrl: false },
  })
}

/** A field with the defaults the generated file writes, plus whatever the test sets. */
export function testField(over: Partial<ModelFieldDetails> & Pick<ModelFieldDetails, "name">): ModelFieldDetails {
  return {
    label: over.name, widget: "text", required: false, readOnly: false, localized: false,
    showInList: false, filterable: false, sortable: false, ...over,
  }
}

/** A model named `Post` on table `posts` with a one-column key, plus whatever the test sets. */
export function testModel(over: Partial<ModelDetails> = {}): ModelDetails {
  return {
    name: "Post", tableName: "posts", label: null, labelPlural: null, primaryKey: ["id"], listColumns: [],
    searchFields: [], defaultSort: null, singleton: false, primaryKeyTyped: false, fields: [], ...over,
  }
}

export function testModels(...models: ModelDetails[]): ModelDetailsDocument {
  return { version: 1, models }
}

export type Row = Record<string, unknown>

/** A request the app sent: where, how, and as whom. */
export interface Sent {
  url: URL
  method: string
  authorization: string | null
  body: unknown
}

/** What a stubbed server answers to a request, or null to let the next rule try. */
export type Answer = (request: Sent) => Response | Promise<Response> | null

function bodyOf(init: RequestInit | undefined): unknown {
  return typeof init?.body === "string" ? JSON.parse(init.body) : null
}

/** Replaces `fetch` with a server that records every request and answers it by the first rule that takes it. */
export function stubServer(...rules: Answer[]): Sent[] {
  const sent: Sent[] = []
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const request = { url, method: init?.method ?? "GET", authorization: new Headers(init?.headers).get("Authorization"), body: bodyOf(init) }
    sent.push(request)
    for (const rule of rules) {
      const answer = rule(request)
      if (answer !== null) return answer
    }
    return Response.json([])
  })
  return sent
}

/** A refusal in the words PostgREST uses for a person the rules do not allow. */
export function refusal(status = 403, message = "permission denied"): Response {
  return Response.json({ message, code: "42501" }, { status })
}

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
  parts?: Partial<TableParts>
}

export interface Shown {
  tree: ReactTestRenderer
  sent: Sent[]
}

const trees: ReactTestRenderer[] = []

/** Unmounts every tree a test showed and puts back what it stubbed. */
export async function cleanUp(): Promise<void> {
  for (const tree of trees.splice(0)) await act(async () => { tree.unmount() })
  vi.unstubAllGlobals()
}

/** `ui` shown to a signed-in person over a stubbed server, and the requests it sends. */
export async function show(ui: ReactElement, options: ShowOptions = {}): Promise<Shown> {
  const sent = stubServer(...(options.rules ?? []))
  const drawn = options.parts === undefined ? ui : <TablePartsProvider parts={options.parts}>{ui}</TablePartsProvider>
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
