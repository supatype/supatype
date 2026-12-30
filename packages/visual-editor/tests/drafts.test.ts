// @vitest-environment jsdom
import {
  draftRowsMessage,
  draftsMessage,
  parseDraftReadMessage,
  type DraftAnswer,
  type DraftReadMessage,
  type PreviewDrafts,
} from "@supatype/client/bindings"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ANSWER_WAIT_MS, DRAFT_WAIT_MS, followDrafts } from "../src/drafts.js"

const STUDIO = "https://studio.example.com"
const API = "https://abc.supatype.io"
const APP = "Bearer app-user-token"
const DRAFTS: PreviewDrafts = {
  apiUrl: API,
  tables: [{ table: "page", key: ["id"] }, { table: "line", key: ["order_id", "n"] }],
}
const PUBLISHED = '[{"id":"1","title":"published"}]'
const DRAFT = '[{"id":"1","title":"draft"}]'

interface Sent {
  url: string
  method: string
  headers: Headers
}

/** A read the page asked of Studio, and the origin it posted it to. */
interface Asked {
  read: DraftReadMessage
  to: string
}

let sent: Sent[] = []
let passed: unknown[][] = []
let asked: Asked[] = []
let published: () => Response
/** What Studio answers a read with: nothing at all when undefined. */
let studio: (read: DraftReadMessage) => DraftAnswer | null | undefined
let stop: () => void
let native: typeof fetch

const json = (body: string, init?: ResponseInit): Response =>
  new Response(body, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } })

const rows = (body: string, over: Partial<DraftAnswer> = {}): DraftAnswer => ({
  status: 200,
  headers: { "content-type": "application/json" },
  body,
  ...over,
})

async function server(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  passed.push([input, init])
  const request = input instanceof Request && init === undefined ? input : new Request(input, init)
  sent.push({ url: request.url, method: request.method, headers: request.headers })
  if (request.signal.aborted) throw new DOMException("Aborted", "AbortError")
  return published()
}

function tell(data: unknown, from: { origin?: string; source?: Window | null } = {}): void {
  const { origin = STUDIO, source = window.parent } = from
  window.dispatchEvent(new MessageEvent("message", { data, origin, source }))
}

/** Studio around the page: it keeps every read posted to it and answers as `studio` says. */
function toStudio(data: unknown, to: unknown): void {
  const read = parseDraftReadMessage(data)
  if (read === null || typeof to !== "string") return
  asked.push({ read, to })
  const answer = studio(read)
  if (answer !== undefined) queueMicrotask(() => tell(draftRowsMessage(read.id, answer)))
}

const read = (path: string, init?: RequestInit): Promise<Response> =>
  window.fetch(`${API}${path}`, { headers: { apikey: "anon", Authorization: APP }, ...init })

beforeEach(() => {
  sent = []
  passed = []
  asked = []
  published = () => json(PUBLISHED)
  studio = () => rows(DRAFT)
  vi.spyOn(window, "postMessage").mockImplementation(toStudio)
  native = window.fetch
  window.fetch = server
  stop = followDrafts(new Set([STUDIO]))
})

afterEach(() => {
  stop()
  window.fetch = native
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("a read of a table with drafts", () => {
  beforeEach(() => tell(draftsMessage(DRAFTS)))

  it("is asked of Studio, at Studio's origin, with only what shapes the answer", async () => {
    const response = await read("/rest/v1/page?order=navOrder.asc", { headers: { apikey: "anon", Authorization: APP, Range: "0-9" } })
    expect(await response.text()).toBe(DRAFT)
    expect(sent).toEqual([])
    expect(asked).toEqual([
      {
        to: STUDIO,
        read: { type: "supatype:draft-read", v: 1, id: asked[0]?.read.id, method: "GET", table: "page", query: "order=navOrder.asc", headers: { Range: "0-9" } },
      },
    ])
  })

  it("never puts the app's login or key in what it posts", async () => {
    await read("/rest/v1/page")
    expect(asked).toHaveLength(1)
    expect(JSON.stringify(asked)).not.toMatch(/app-user-token|anon|Authorization|apikey/)
  })

  it("takes a Request object, and a HEAD, which gets no body", async () => {
    await window.fetch(new Request(`${API}/rest/v1/page`, { headers: { Authorization: APP } }))
    const head = await window.fetch(new URL(`${API}/rest/v1/page`), { method: "HEAD" })
    expect(await head.text()).toBe("")
    expect(asked.map(({ read: each }) => each.method)).toEqual(["GET", "HEAD"])
  })

  it.each<[string, DraftAnswer | null]>([
    ["has no answer to give", null],
    ["passes on a refusal", rows("{}", { status: 400 })],
  ])("gives the app its own answer when Studio %s", async (_why, answer) => {
    studio = () => answer
    expect(await (await read("/rest/v1/page")).text()).toBe(PUBLISHED)
    expect(asked).toHaveLength(1)
    expect(sent.map((request) => request.headers.get("Authorization"))).toEqual([APP])
  })

  it("gives the app its own answer when Studio is silent past its limit", async () => {
    vi.useFakeTimers()
    studio = () => undefined
    const reading = read("/rest/v1/page")
    await vi.advanceTimersByTimeAsync(ANSWER_WAIT_MS - 1)
    expect(sent).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(await (await reading).text()).toBe(PUBLISHED)
  })

  it.each([
    ["another origin", { origin: "https://evil.example.com" }],
    ["another window", { source: null }],
  ])("takes no rows from %s", async (_what, from) => {
    studio = () => undefined
    const reading = read("/rest/v1/page")
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    const id = asked[0]?.read.id ?? ""
    tell(draftRowsMessage(id, rows('[{"id":"forged"}]')), from)
    tell(draftRowsMessage(id, rows(DRAFT)))
    expect(await (await reading).text()).toBe(DRAFT)
  })

  it("rejects as the app's own would when the read is given up", async () => {
    studio = () => undefined
    const controller = new AbortController()
    const reading = read("/rest/v1/page", { signal: controller.signal })
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    controller.abort()
    await expect(reading).rejects.toThrow(/abort/i)
  })
})

describe("everything else", () => {
  beforeEach(() => tell(draftsMessage(DRAFTS)))

  it.each<[string, string, RequestInit?]>([
    ["a write", `${API}/rest/v1/page`, { method: "PATCH", body: "{}" }],
    ["sign-in", `${API}/auth/v1/token`, { method: "POST", body: "{}" }],
    ["the signed-in user", `${API}/auth/v1/user`],
    ["storage", `${API}/storage/v1/object/public/pictures/a.png`],
    ["a function", `${API}/functions/v1/hello`],
    ["a database function", `${API}/rest/v1/rpc/page`],
    ["a table without drafts", `${API}/rest/v1/comment`],
    ["a table of the same name elsewhere", "https://other.example.com/rest/v1/page"],
    ["a table below another path", `${API}/other/rest/v1/page`],
    ["a read naming its own profile", `${API}/rest/v1/page`, { headers: { "Accept-Profile": "public" } }],
  ])("passes %s through untouched", async (_what, url, init) => {
    await window.fetch(url, init)
    expect(passed).toEqual([[url, init]])
    expect(asked).toEqual([])
  })
})

describe("hearing from Studio", () => {
  it.each([
    ["another origin", { origin: "https://evil.example.com" }],
    ["another window", { source: null }],
  ])("believes nothing from %s", async (_what, from) => {
    vi.useFakeTimers()
    tell(draftsMessage(DRAFTS), from)
    const reading = read("/rest/v1/page")
    await vi.advanceTimersByTimeAsync(DRAFT_WAIT_MS)
    await reading
    expect(asked).toEqual([])
    expect(sent).toHaveLength(1)
  })

  it("holds a read until the drafts arrive", async () => {
    const reading = read("/rest/v1/page")
    await Promise.resolve()
    expect([...sent, ...asked]).toEqual([])
    tell(draftsMessage(DRAFTS))
    expect(await (await reading).text()).toBe(DRAFT)
  })

  it("waits no longer than its limit, counted from the start of the page", async () => {
    stop()
    vi.useFakeTimers()
    stop = followDrafts(new Set([STUDIO]))
    const reading = read("/rest/v1/page")
    await vi.advanceTimersByTimeAsync(DRAFT_WAIT_MS - 1)
    expect(sent).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(await (await reading).text()).toBe(PUBLISHED)
    await read("/rest/v1/page")
    expect(sent).toHaveLength(2)
  })

  it("stops waiting when Studio says none are coming", async () => {
    const reading = read("/rest/v1/page")
    tell(draftsMessage(null))
    await reading
    expect(sent).toHaveLength(1)
    expect(asked).toEqual([])
  })
})

describe("a joined read", () => {
  const live = '[{"id":"1","heading":"old","author":{"name":"Ann"},"views":9007199254740993},\n {"id":"2","heading":"kept","author":null,"views":1}]'
  const drafts = '[{"id":"1","title":"new","views":9007199254740995,"author":"x"}]'
  const answering = (body: string): void => {
    published = () => json(body, { headers: { ETag: '"v1"' } })
  }

  beforeEach(() => {
    tell(draftsMessage(DRAFTS))
    answering(live)
    studio = () => rows(drafts)
  })

  it("is the published answer with the drafts' values laid over its columns, every digit kept", async () => {
    const response = await read("/rest/v1/page?select=id,heading:title,author:people(name),views&order=id", {
      headers: { apikey: "anon", Authorization: APP, "If-None-Match": '"v0"' },
    })
    expect(await response.text()).toBe(
      '[{"id":"1","heading":"new","author":{"name":"Ann"},"views":9007199254740995},{"id":"2","heading":"kept","author":null,"views":1}]',
    )
    expect(response.headers.has("ETag")).toBe(false)
    const [original] = sent
    expect(original?.headers.get("Authorization")).toBe(APP)
    expect(original?.headers.has("If-None-Match")).toBe(false)
    expect(asked[0]?.read).toMatchObject({ method: "GET", table: "page", headers: { Accept: "application/json" } })
    expect(decodeURIComponent(asked[0]?.read.query ?? "")).toBe('select=*&id=in.("1","2")')
  })

  it("lays a draft over the one row single() asks for", async () => {
    answering('{"id":"1","title":"old","author":{"name":"Ann"}}')
    const response = await read("/rest/v1/page?select=*,author:people(name)")
    expect(await response.json()).toEqual({ id: "1", title: "new", author: { name: "Ann" } })
  })

  it("matches rows by every column of a composite key", async () => {
    answering('[{"order_id":1,"n":2,"qty":1,"p":{}}]')
    studio = () => rows('[{"order_id":1,"n":2,"qty":5}]')
    const response = await read("/rest/v1/line?select=order_id,n,qty,p(x)")
    expect(await response.text()).toBe('[{"order_id":1,"n":2,"qty":5,"p":{}}]')
    expect(new URLSearchParams(asked[0]?.read.query).get("or")).toBe("(and(order_id.eq.1,n.eq.2))")
  })

  it.each([
    ["the key was not selected", "select=title,author:people(name)", '[{"title":"old","author":null}]'],
    ["a spread could name any column", "select=*,...people(title)", '[{"id":"1","title":"the author\'s"}]'],
  ])("is left alone when %s", async (_why, query, body) => {
    answering(body)
    expect(await (await read(`/rest/v1/page?${query}`)).text()).toBe(body)
    expect(sent).toHaveLength(1)
    expect(asked).toEqual([])
  })

  it("is left alone when the drafts cannot be read", async () => {
    studio = () => null
    expect(await (await read("/rest/v1/page?select=id,author:people(name)")).text()).toBe(live)
    expect(asked).toHaveLength(1)
  })
})
