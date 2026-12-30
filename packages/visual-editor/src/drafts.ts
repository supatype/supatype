/**
 * In the app builder's preview the app shows what is saved, published or not. Studio says which tables have
 * drafts to offer, and a read of one of them is asked of Studio, which reads it with a preview link it
 * alone holds and posts the rows back. This page is given rows, never a code or a token. Whatever this
 * page is given, every script on it can read. Nothing else is changed, and a read that Studio does not
 * answer gets the app its own request's answer.
 */
import {
  draftReadMessage,
  parseDraftRowsMessage,
  parseDraftsMessage,
  type DraftAnswer,
  type DraftTable,
  type PreviewDrafts,
} from "@supatype/client/bindings"
import { isJoined, layOver } from "./drafts-joins.js"

/** How long reads wait, from the page's start, to hear whether drafts are coming. */
export const DRAFT_WAIT_MS = 1500
/** How long one read waits for Studio's answer before the app gets its own. */
export const ANSWER_WAIT_MS = 10_000
/** The only paths worth waiting for: a read of one table. */
const TABLE_PATH = /\/rest\/v1\/[^/]+$/
/** The headers that shape an answer. Studio sends its own login and keys, so no others are passed on. */
const FORWARDED = ["Accept", "Range", "Range-Unit", "Prefer"]

interface Source {
  drafts: PreviewDrafts
  /** The origin of the Studio that offered them, the only one a read is posted to. */
  studio: string
}

/** A read of a listed table, and what asking its drafts needs. */
interface TableRead {
  request: Request
  table: DraftTable
  source: Source
}

type Original = typeof fetch
type Ask = (read: TableRead, method: "GET" | "HEAD", query: string, headers: Record<string, string>) => Promise<DraftAnswer | null>

/** The request as a read that may be of a table's drafts, or null for everything that passes through. */
function readOf(input: RequestInfo | URL, init: RequestInit | undefined): Request | null {
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase()
  if (method !== "GET" && method !== "HEAD") return null
  try {
    const request = new Request(input instanceof Request ? input : new URL(input, document.baseURI), init)
    // An app that names a profile has chosen which schema answers.
    return TABLE_PATH.test(new URL(request.url).pathname) && !request.headers.has("Accept-Profile") ? request : null
  } catch {
    // Not a request at all: the browser's own fetch says so.
    return null
  }
}

/** The listed table the request is for, at exactly the API's own address. */
function tableOf({ apiUrl, tables }: PreviewDrafts, address: string): DraftTable | undefined {
  const url = new URL(address)
  const root = `${apiUrl.replace(/\/$/, "")}/rest/v1/`
  return tables.find(({ table }) => `${url.origin}${url.pathname}` === new URL(`${root}${encodeURIComponent(table)}`).href)
}

function forwarded(headers: Headers): Record<string, string> {
  return Object.fromEntries(
    FORWARDED.flatMap((name) => {
      const value = headers.get(name)
      return value === null ? [] : [[name, value]]
    }),
  )
}

/** Reads asked of Studio that wait for their answer. */
class StudioReads {
  private readonly waiting = new Map<string, (answer: DraftAnswer | null) => void>()
  /** Told apart from the reads of the page that was here before, whose answers may still arrive. */
  private readonly page = Math.random().toString(36).slice(2)
  private asked = 0

  readonly ask: Ask = ({ request, table, source }, method, query, headers) => {
    if (request.signal.aborted) return Promise.resolve(null)
    this.asked += 1
    const id = `${this.page}-${this.asked}`
    return new Promise((resolve) => {
      const done = (answer: DraftAnswer | null): void => {
        clearTimeout(timer)
        this.waiting.delete(id)
        request.signal.removeEventListener("abort", gone)
        resolve(answer)
      }
      const gone = (): void => done(null)
      const timer = setTimeout(gone, ANSWER_WAIT_MS)
      request.signal.addEventListener("abort", gone)
      this.waiting.set(id, done)
      window.parent.postMessage(draftReadMessage({ id, method, table: table.table, query, headers }), source.studio)
    })
  }

  take(id: string, answer: DraftAnswer | undefined): void {
    this.waiting.get(id)?.(answer ?? null)
  }

  stop(): void {
    for (const done of this.waiting.values()) done(null)
  }
}

/** Studio's answer as the response the app's read gets, or null when there is none to give. */
function responseOf(method: string, answer: DraftAnswer | null): Response | null {
  if (answer === null || answer.status < 200 || answer.status > 299) return null
  const empty = method === "HEAD" || answer.status === 204 || answer.status === 205
  return new Response(empty ? null : answer.body, { status: answer.status, headers: answer.headers })
}

async function draftRead(ask: Ask, read: TableRead): Promise<Response | null> {
  const method = read.request.method === "HEAD" ? "HEAD" : "GET"
  const query = new URL(read.request.url).search.slice(1)
  return responseOf(method, await ask(read, method, query, forwarded(read.request.headers)))
}

/** The draft rows of a joined read's keys, asked of the table alone. */
function keyReader(ask: Ask, read: TableRead): (query: URLSearchParams) => Promise<string | null> {
  return async (query) => {
    const answer = await ask(read, "GET", query.toString(), { Accept: "application/json" })
    const response = responseOf("GET", answer)
    return response === null ? null : response.text()
  }
}

/** The answer with its body replaced: what described the old one no longer does. */
function rewritten(response: Response, body: string): Response {
  const headers = new Headers(response.headers)
  for (const name of ["Content-Length", "Content-Encoding", "ETag"]) headers.delete(name)
  return new Response(body, { status: response.status, statusText: response.statusText, headers })
}

async function joinedRead(send: Original, ask: Ask, read: TableRead, select: string): Promise<Response> {
  const request = new Request(read.request)
  // A "not modified" answer would have no rows to lay drafts over.
  request.headers.delete("If-None-Match")
  const response = await send(request)
  if (!response.ok || request.method !== "GET" || !(response.headers.get("Content-Type") ?? "").includes("json")) return response
  try {
    const body = await layOver({ body: await response.clone().text(), select, key: read.table.key, read: keyReader(ask, read) })
    return body === null ? response : rewritten(response, body)
  } catch {
    return response
  }
}

/** What is known of the drafts: nothing yet, none, or what Studio offers. */
class Drafts {
  private source: Source | null | undefined
  private readonly waiting = new Set<() => void>()
  private readonly timer: ReturnType<typeof setTimeout>
  readonly reads = new StudioReads()

  constructor(private readonly send: Original) {
    this.timer = setTimeout(() => this.settle(this.source ?? null), DRAFT_WAIT_MS)
  }

  take(drafts: PreviewDrafts | undefined, studio: string): void {
    this.settle(drafts === undefined ? null : { drafts, studio })
  }

  private settle(source: Source | null): void {
    clearTimeout(this.timer)
    this.source = source
    for (const done of this.waiting) done()
  }

  /** The source once it is known, or null. A read given up on stops waiting at once. */
  private known(signal: AbortSignal): Promise<Source | null> {
    if (this.source !== undefined || signal.aborted) return Promise.resolve(this.source ?? null)
    return new Promise((resolve) => {
      const done = (): void => {
        this.waiting.delete(done)
        signal.removeEventListener("abort", done)
        resolve(this.source ?? null)
      }
      this.waiting.add(done)
      signal.addEventListener("abort", done)
    })
  }

  async fetch(request: Request, input: RequestInfo | URL, init: RequestInit | undefined): Promise<Response> {
    const source = await this.known(request.signal)
    const table = source === null ? undefined : tableOf(source.drafts, request.url)
    if (source === null || table === undefined) return this.send(input, init)
    const read = { request, table, source }
    const select = new URL(request.url).searchParams.get("select")
    if (select !== null && isJoined(select)) return joinedRead(this.send, this.reads.ask, read, select)
    return (await draftRead(this.reads.ask, read)) ?? this.send(input, init)
  }

  stop(): void {
    this.settle(null)
    this.reads.stop()
  }
}

/**
 * Wraps `window.fetch` and listens for what the framing Studio, at a trusted origin, offers and answers.
 * Call it before the bridge says it is ready. Returns the way to undo both.
 */
export function followDrafts(trusted: ReadonlySet<string>): () => void {
  const before = window.fetch
  const send: Original = (input, init) => before.call(window, input, init)
  const drafts = new Drafts(send)
  const onMessage = (event: MessageEvent): void => {
    if (event.source !== window.parent || !trusted.has(event.origin)) return
    const rows = parseDraftRowsMessage(event.data)
    const offer = rows === null ? parseDraftsMessage(event.data) : null
    if (rows === null && offer === null) return
    // The app's own listeners come after this one and have no use for these.
    event.stopImmediatePropagation()
    if (rows !== null) drafts.reads.take(rows.id, rows.answer)
    else drafts.take(offer?.drafts, event.origin)
  }
  window.addEventListener("message", onMessage, true)
  window.fetch = (input, init) => {
    const request = readOf(input, init)
    return request === null ? send(input, init) : drafts.fetch(request, input, init)
  }
  return () => {
    window.removeEventListener("message", onMessage, true)
    window.fetch = before
    drafts.stop()
  }
}
