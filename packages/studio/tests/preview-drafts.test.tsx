// @vitest-environment jsdom
import React, { useRef } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest"
import { draftReadMessage, draftRowsMessage, draftsMessage, readyMessage, type DraftRead } from "@supatype/client/bindings"
import type { AdminConfig, ModelConfig } from "../src/config.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { usePreviewDrafts, type PreviewDraftsAccess } from "../src/hooks/usePreviewDrafts.js"
import { isJsonObject } from "../src/lib/json.js"
import { act, testClient, testConfig, testModel } from "./support.js"

/**
 * What the preview's frame is told of drafts, the reads Studio makes for it, and the project link that is
 * made, renewed and withdrawn for them without ever reaching the frame.
 */

const PAGE = "https://app.example.com"
const API = "https://abc.supatype.io"
const MINUTE = 60 * 1000
const ACCESS: PreviewDraftsAccess = { apiUrl: API, anonKey: "anon-key", all: true, publicTables: [] }

const drafted = (over: Partial<ModelConfig>): ModelConfig =>
  testModel({ versions: { drafts: true, keep: 10, versionsTable: "v", localizedColumns: [] }, ...over })

const CONFIG = testConfig({
  models: [
    drafted({ tableName: "page" }),
    drafted({ tableName: "line", primaryKey: "order_id", primaryKeyColumns: ["order_id", "n"] }),
    testModel({ tableName: "comment" }),
    testModel({ tableName: "audit", versions: { drafts: false, keep: 10, versionsTable: "v", localizedColumns: [] } }),
  ],
})
const TABLES = [{ table: "page", key: ["id"] }, { table: "line", key: ["order_id", "n"] }]
const ROWS = '[{"id":"1","title":"draft"}]'

interface Call {
  url: string
  method: string
  headers: Headers
  body: unknown
  credentials: RequestCredentials | undefined
  keepalive: boolean | undefined
}

let post: MockInstance<Window["postMessage"]>
let root: Root | null
let calls: Call[]
/** The longest life the project gives a link, or 0 to refuse every mint. */
let ceiling: number
/** What the API answers a table read with. */
let tableAnswer: () => Response
/** The lifetime the server gives a link minted without one. */
let ownLifetime: number

function mint(body: unknown): Response {
  const wanted = isJsonObject(body) && typeof body["ttl"] === "number" ? body["ttl"] : undefined
  if (ceiling === 0) return Response.json({ message: "not allowed" }, { status: 403 })
  if (wanted !== undefined && wanted > ceiling) return Response.json({ message: `a project link may live at most ${ceiling}s` }, { status: 400 })
  const made = mints().length
  const expiresAt = new Date(Date.now() + (wanted ?? ownLifetime) * 1000).toISOString()
  return Response.json({ id: `pl_${made}`, code: `secret-code-${made}`, scope: "project", expiresAt })
}

async function gateway(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input)
  const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
  calls.push({ url, method: init?.method ?? "GET", headers: new Headers(init?.headers), body, credentials: init?.credentials, keepalive: init?.keepalive })
  if (url.includes("/rest/v1/")) return tableAnswer()
  if (url.endsWith("/preview-links/resolve")) return Response.json({ token: "secret-token", expiresAt: new Date(Date.now() + MINUTE).toISOString() })
  if (url.endsWith("/revoke")) return Response.json({ revoked: true })
  return mint(body)
}

interface Shown {
  allowed?: boolean
  access?: PreviewDraftsAccess | undefined
  config?: AdminConfig
}

function Host({ allowed, access }: { allowed: boolean; access: PreviewDraftsAccess | undefined }): React.ReactElement {
  const ref = useRef<HTMLIFrameElement>(null)
  usePreviewDrafts({ ref, origin: PAGE, allowed, access })
  return <iframe ref={ref} title="preview" />
}

const settle = (ms = 0): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

const client = testClient({ url: "http://localhost:8000/preview", token: "t", retry: false })

async function show(shown: Shown = {}): Promise<void> {
  const { allowed = true, config = CONFIG } = shown
  const access = "access" in shown ? shown.access : ACCESS
  await act(async () => {
    root?.render(
      <AdminConfigContext.Provider value={config}>
        <AdminClientContext.Provider value={client}>
          <Host allowed={allowed} access={access} />
        </AdminClientContext.Provider>
      </AdminConfigContext.Provider>,
    )
  })
  await settle()
}

async function from(data: unknown, origin = PAGE, source: Window | null = window): Promise<void> {
  const event = Object.assign(new Event("message"), { data, origin, source })
  await act(async () => { window.dispatchEvent(event) })
  await settle()
}

const ready = (origin?: string, source?: Window | null): Promise<void> => from(readyMessage(), origin, source)

const asking = (over: Partial<DraftRead> = {}): DraftRead => ({ id: "r1", method: "GET", table: "page", query: "order=navOrder.asc", headers: {}, ...over })
const ask = (over: Partial<DraftRead> = {}, origin?: string, source?: Window | null): Promise<void> =>
  from(draftReadMessage(asking(over)), origin, source)

const close = async (): Promise<void> => {
  await act(async () => { root?.unmount() })
  root = null
}

const told = (): unknown[] => post.mock.calls.map((call): unknown => call[0])
const posted = (path: string): Call[] => calls.filter((call) => new URL(call.url).pathname.endsWith(path))
const mints = (): unknown[] => posted("/preview-links").map((call) => call.body)
const revoked = (): string[] => posted("/revoke").map((call) => new URL(call.url).pathname.replace(/^.*\/preview-links\//, ""))
const reads = (): Call[] => calls.filter((call) => call.url.includes("/rest/v1/"))
const offer = draftsMessage({ apiUrl: API, tables: TABLES })
const answered = draftRowsMessage("r1", { status: 200, headers: { "content-type": "application/json" }, body: ROWS })
const refused = draftRowsMessage("r1", null)

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  calls = []
  ceiling = 86_400
  ownLifetime = 600
  tableAnswer = () => new Response(ROWS, { headers: { "Content-Type": "application/json" } })
  vi.stubGlobal("fetch", gateway)
  post = vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(window)
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
  const container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await close()
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("what the preview is told", () => {
  it("is the API address and the tables, posted to its origin only, again at each ready", async () => {
    await show()
    post.mockClear()
    await ready()
    expect(post.mock.calls).toEqual([[offer, PAGE]])
  })

  it("never holds the link's code or its token", async () => {
    await show()
    await ready()
    await ask()
    expect(posted("/preview-links/resolve")).toHaveLength(1)
    expect(JSON.stringify(post.mock.calls)).not.toMatch(/secret-code|secret-token|pl_1/)
  })

  it("answers no ready but the framed page's own", async () => {
    await show()
    post.mockClear()
    await ready("https://evil.example.com")
    await ready(PAGE, null)
    expect(told()).toEqual([])
  })

  it("names only the tables anyone may read, where not every model is offered", async () => {
    await show({ access: { ...ACCESS, all: false, publicTables: ["page", "comment"] } })
    post.mockClear()
    await ready()
    expect(told()).toEqual([draftsMessage({ apiUrl: API, tables: [{ table: "page", key: ["id"] }] })])
    await ask({ table: "line", query: "" })
    expect(reads()).toEqual([])
    expect(told().at(-1)).toEqual(refused)
  })

  it("is nothing while what may be offered is unknown", async () => {
    await show({ access: undefined })
    await ready()
    expect(mints()).toEqual([])
    expect(told()).toEqual([])
    await ask()
    expect(told()).toEqual([refused])
    expect(reads()).toEqual([])
  })

  it.each<[string, Shown]>([
    ["the person may not edit", { allowed: false }],
    ["no model keeps drafts", { config: testConfig({ models: [testModel({ tableName: "comment" })] }) }],
    ["none of them may be read by anyone", { access: { ...ACCESS, all: false } }],
  ])("is that none are coming, with no link made, when %s", async (_why, shown) => {
    await show(shown)
    post.mockClear()
    await ready()
    expect(mints()).toEqual([])
    expect(told()).toEqual([draftsMessage(null)])
  })
})

describe("a read the preview asks for", () => {
  it("is made by Studio with the link's token, and only the rows go back to the preview's origin", async () => {
    await show()
    post.mockClear()
    await ask({ headers: { Accept: "application/json", Range: "0-9", Prefer: "count=exact" } })
    const [exchange] = posted("/preview-links/resolve")
    expect([exchange?.body, exchange?.credentials, exchange?.headers.get("apikey")]).toEqual([{ code: "secret-code-1" }, "omit", "anon-key"])
    const [made] = reads()
    expect(made?.url).toBe(`${API}/rest/v1/page?order=navOrder.asc`)
    expect(Object.fromEntries(made?.headers ?? [])).toEqual({
      accept: "application/json", range: "0-9", prefer: "count=exact",
      apikey: "anon-key", authorization: "Bearer secret-token", "accept-profile": "draft",
    })
    expect(made?.credentials).toBe("omit")
    expect(post.mock.calls).toEqual([[answered, PAGE]])
  })

  it.each([
    ["another origin", "https://evil.example.com", window],
    ["another window", PAGE, null],
  ])("is not heard from %s", async (_what, origin, source) => {
    await show()
    post.mockClear()
    await ask({}, origin, source)
    expect(reads()).toEqual([])
    expect(told()).toEqual([])
  })

  it.each<[string, Partial<DraftRead>]>([
    ["a table not offered", { table: "comment" }],
    ["a model with versions and no drafts", { table: "audit" }],
    ["a history table", { table: "page_versions" }],
    ["a path out of the table", { table: "../rpc/all" }],
    ["a database function", { table: "rpc/all" }],
    ["an embedded resource", { query: "select=*,author:people(name)" }],
    ["a header of its own", { headers: { Authorization: "Bearer x" } }],
    ["another profile", { headers: { "Accept-Profile": "public" } }],
  ])("is not made for %s", async (_what, over) => {
    await show()
    post.mockClear()
    await ask(over)
    expect(reads()).toEqual([])
    expect(told()).toEqual([refused])
  })

  it.each([
    ["the API refuses", () => Response.json({ code: "PGRST200" }, { status: 400 })],
    ["the answer is too big", () => new Response("x".repeat(2 * 1024 * 1024 + 1))],
  ])("has no rows when %s", async (_why, answer) => {
    tableAnswer = answer
    await show()
    post.mockClear()
    await ask()
    expect(reads()).toHaveLength(1)
    expect(told()).toEqual([refused])
  })

  it("has its rows kept back when the table stops being offered while it is being read", async () => {
    let answer: (response: Response) => void = () => undefined
    const held = new Promise<Response>((resolve) => { answer = resolve })
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await gateway(input, init)
      return String(input).includes("/rest/v1/") ? held : response
    })
    await show()
    post.mockClear()
    await ask({ table: "line" })
    expect(reads()).toHaveLength(1)
    await show({ access: { ...ACCESS, all: false, publicTables: ["page"] } })
    answer(new Response(ROWS))
    await settle()
    expect(told()).toContainEqual(refused)
    expect(told()).not.toContainEqual(answered)
  })

  it("is not made past the limit, until time has passed", async () => {
    await show()
    for (let n = 0; n < 121; n += 1) await ask()
    expect(reads()).toHaveLength(120)
    expect(told().at(-1)).toEqual(refused)
    await settle(10_000)
    await ask()
    expect(reads()).toHaveLength(121)
  })
})

describe("the link", () => {
  it("lives ten minutes and is renewed before it ends, the old one withdrawn, the last one at the close", async () => {
    await show()
    expect(mints()).toEqual([{ scope: "project", ttl: 600 }])
    await settle(9 * MINUTE - 1000)
    expect(mints()).toHaveLength(1)
    await settle(1000)
    expect(mints()).toHaveLength(2)
    expect(revoked()).toEqual(["pl_1/revoke"])
    await close()
    expect(revoked()).toEqual(["pl_1/revoke", "pl_2/revoke"])
  })

  it("is withdrawn when the page is left, outliving it, and made again if the page comes back", async () => {
    await show()
    await act(async () => { window.dispatchEvent(new Event("pagehide")) })
    await settle()
    expect(revoked()).toEqual(["pl_1/revoke"])
    expect(posted("/revoke")[0]?.keepalive).toBe(true)
    await ask()
    expect(reads()).toEqual([])
    await settle(20 * MINUTE)
    expect(mints()).toHaveLength(1)
    await act(async () => { window.dispatchEvent(new Event("pageshow")) })
    await settle()
    expect(mints()).toHaveLength(2)
  })

  it("is withdrawn when it arrives after the preview closed", async () => {
    let answer: () => void = () => undefined
    const held = new Promise<void>((resolve) => { answer = resolve })
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await gateway(input, init)
      await held
      return response
    })
    await show()
    await close()
    expect(revoked()).toEqual([])
    answer()
    await settle()
    expect(revoked()).toEqual(["pl_1/revoke"])
  })

  it("takes the project's own lifetime where ten minutes is past its ceiling", async () => {
    ceiling = 300
    ownLifetime = 300
    await show()
    expect(mints()).toEqual([{ scope: "project", ttl: 600 }, { scope: "project" }])
    await ask()
    expect(reads()).toHaveLength(1)
  })

  it("is not asked for without a lifetime after any other refusal", async () => {
    ceiling = 0
    await show()
    post.mockClear()
    await ready()
    expect(mints()).toEqual([{ scope: "project", ttl: 600 }])
    expect(told()).toEqual([draftsMessage(null)])
    await settle(20 * MINUTE)
    expect(mints()).toHaveLength(1)
  })

  it("is dropped, and withdrawn, when it would outlive an hour", async () => {
    ceiling = 300
    ownLifetime = 7200
    await show()
    post.mockClear()
    await ready()
    await ask()
    expect(revoked()).toEqual(["pl_2/revoke"])
    expect(reads()).toEqual([])
    expect(told()).toEqual([draftsMessage(null), refused])
  })

  it("is withdrawn when the person may no longer edit", async () => {
    await show()
    await show({ allowed: false })
    expect(revoked()).toEqual(["pl_1/revoke"])
    expect(told().at(-1)).toEqual(draftsMessage(null))
    await ask()
    expect(reads()).toEqual([])
  })
})
