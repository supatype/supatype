import React from "react"
import type { ModelDetailsDocument, ModelFieldDetails } from "@supatype/common/model-details"
import type { AutoParts } from "../../src/auto/parts.js"
import { useRecordForm, type RecordForm, type RecordFormOptions } from "../../src/auto/form/use-record-form.js"
import type { SaveResult } from "../../src/auto/form/save-record.js"
import { SupatypeProvider } from "../../src/context.js"
import { act, testClient, testField, testModel, testModels, inProviders, mount, settle, stubServer, type Answer, type Mounted, type Sent } from "./support.js"

/** What the suites that draw a record form share: a model, a server that holds posts, and a probe of the hook. */

const BY_NAME = (name: string, widget: ModelFieldDetails["widget"], over: Partial<ModelFieldDetails> = {}): ModelFieldDetails =>
  testField({ name, label: name[0]?.toUpperCase() + name.slice(1), widget, ...over })

export const POST_FIELDS: ModelFieldDetails[] = [
  BY_NAME("id", "uuid"),
  BY_NAME("title", "text", { required: true, validation: { maxLength: 10 } }),
  BY_NAME("body", "textarea", { validation: { minLength: 5 } }),
  BY_NAME("views", "number", { validation: { min: 0 } }),
  BY_NAME("author", "relation", { options: { target: "authors", cardinality: "belongsTo", foreignKey: "author_id" } }),
  BY_NAME("created_at", "datetime", { readOnly: true }),
  BY_NAME("tags", "multirelation", { options: { target: "tags", cardinality: "manyToMany" } }),
]

export const POSTS = testModel({ name: "Post", tableName: "posts", label: "Post", labelPlural: "Posts", fields: POST_FIELDS })
export const AUTHORS = testModel({ name: "Author", tableName: "authors", primaryKey: ["id"], fields: [BY_NAME("id", "uuid"), BY_NAME("name", "text")] })
export const POST_MODELS = testModels(POSTS, AUTHORS)

/** A model like posts whose key a person types: the code of a place. */
export const PLACES = testModel({
  name: "Place",
  tableName: "places",
  primaryKey: ["code"],
  primaryKeyTyped: true,
  fields: [BY_NAME("code", "text", { required: true }), BY_NAME("name", "text")],
})

export const A_POST = { id: "p1", title: "Hello", body: "Some body text", views: 3, author_id: "a1", created_at: "2026-01-01T00:00:00Z" }

/** A write the server received. */
export interface Write {
  method: string
  /** The query string, decoded: `id=eq.p1`. */
  query: string
  body: unknown
  prefer: string | null
  /** The `Supatype-Expected-Version` header, or null. */
  expected: string | null
}

export interface PostsServer {
  sent: Sent[]
  writes: Write[]
}

/** How a write is answered, or null to let it be answered as the server would when it accepts it. */
export type WriteRule = (write: Write) => Response | Promise<Response> | null

export interface PostsServerOptions {
  /** What reading the table gives. */
  rows?: Record<string, unknown>[]
  /** Answers a write; the default accepts it, and returns the row when asked to. */
  onWrite?: WriteRule
  /** Further rules, tried first. */
  rules?: Answer[]
}

function bodyOf(init: RequestInit | undefined): unknown {
  return typeof init?.body === "string" ? JSON.parse(init.body) : null
}

function accepted(write: Write, row: Record<string, unknown>): Response {
  const stored = { ...row, ...(typeof write.body === "object" && write.body !== null ? write.body : {}) }
  return write.prefer?.includes("return=representation") === true ? Response.json([stored], { status: 201 }) : new Response(null, { status: 204 })
}

/** A server whose `posts` table holds `rows`, recording every write it is sent. Call before mounting. */
export function postsServer({ rows = [], onWrite = () => null, rules = [] }: PostsServerOptions = {}): PostsServer {
  const writes: Write[] = []
  const table: Answer = ({ url, method }, init) => {
    if (!url.pathname.endsWith("/posts") && !url.pathname.endsWith("/places")) return null
    if (method === "GET") return Response.json(rows)
    const write = { method, query: decodeURIComponent(url.search), body: bodyOf(init), prefer: new Headers(init?.headers).get("Prefer"), expected: new Headers(init?.headers).get("Supatype-Expected-Version") }
    writes.push(write)
    return onWrite(write) ?? accepted(write, rows[0] ?? {})
  }
  return { sent: stubServer(...rules, table), writes }
}

/** The refusal PostgREST gives, with the Postgres detail line. */
export function refusedWith(status: number, body: Record<string, string>): Response {
  return Response.json(body, { status })
}

/** The latest result of the hook, read through `now()`. */
export interface Probed {
  now(): RecordForm
  /** Draws the hook again with other options, as a route change does; does not wait for the answers. */
  change(options: RecordFormOptions): Promise<void>
}

function Probe({ table, options, into }: { table: string; options: RecordFormOptions; into: { current: RecordForm | null } }): null {
  into.current = useRecordForm(table, options)
  return null
}

/** `useRecordForm` mounted under a signed-in provider. */
export async function probeForm(table: string, options: RecordFormOptions = {}, models = POST_MODELS): Promise<Probed> {
  const into: { current: RecordForm | null } = { current: null }
  const client = testClient()
  const draw = (next: RecordFormOptions): React.ReactElement => (
    <SupatypeProvider client={client} models={models}><Probe table={table} options={next} into={into} /></SupatypeProvider>
  )
  const view = await mount(draw(options))
  await settle()
  return {
    now: () => {
      if (into.current === null) throw new Error("the hook did not render")
      return into.current
    },
    change: async (next) => {
      await act(() => { view.root.render(draw(next)) })
    },
  }
}

/** Edit fields as the person would, then save, in acts so the hook's state is current; resolves with what the save gave. */
export async function typeAndSave(form: Probed, edits: Record<string, unknown>): Promise<SaveResult> {
  await act(() => { for (const [name, value] of Object.entries(edits)) form.now().setValue(name, value) })
  let result: SaveResult | undefined
  await act(async () => { result = await form.now().save() })
  await settle()
  if (result === undefined) throw new Error("no result")
  return result
}

export interface ShowFormOptions extends PostsServerOptions {
  models?: ModelDetailsDocument
  parts?: Partial<AutoParts>
}

/** `ui` mounted as a signed-in person over a server that holds posts; the writes it receives come back. */
export async function showForm(ui: React.ReactElement, options: ShowFormOptions = {}): Promise<Mounted & PostsServer> {
  const server = postsServer(options)
  const view = await mount(inProviders(ui, { models: options.models ?? POST_MODELS, ...(options.parts !== undefined && { parts: options.parts }) }))
  await settle()
  return { ...view, ...server }
}
