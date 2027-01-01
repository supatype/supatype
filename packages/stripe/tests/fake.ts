// A Stripe, a database API and an auth server held in memory, behind one stubbed `fetch`.
import { vi } from "vitest"
import type { FunctionContext, Row } from "../src/shared/context.js"
import { record } from "../src/shared/values.js"

export const KEY = "sk_test_fakefakefake"
export const USER = "11111111-1111-4111-8111-111111111111"
export const OTHER = "22222222-2222-4222-8222-222222222222"

export interface Call {
  method: string
  url: URL
  headers: Headers
  form: Record<string, string>
  body: string
  signal: AbortSignal | null
}

type Answer = [status: number, body: unknown]

const KEY_PATH = "/integrations/v1/connections/stripe/key"

const PREFIX: Record<string, string> = {
  products: "prod",
  prices: "price",
  customers: "cus",
  coupons: "co",
  promotion_codes: "promo",
  webhook_endpoints: "we",
  "checkout/sessions": "cs",
  "billing_portal/sessions": "bps",
}

const NOT_FOUND: Answer = [404, { error: { message: "No such object" } }]

/** One page, as Stripe gives it. */
function listed(all: Row[], params: URLSearchParams): Row {
  const from = all.findIndex((row) => row["id"] === params.get("starting_after")) + 1
  const to = from + Number(params.get("limit") ?? 10)
  return { data: all.slice(from, to), has_more: to < all.length }
}

export class Fake {
  calls: Call[] = []
  tables: Record<string, Row[]> = {}
  /** Records Stripe holds, by the path they are fetched at. */
  records = new Map<string, Row>()
  /** Lists Stripe holds, by path, newest first. */
  lists: Record<string, Row[]> = {}
  /** Authorization header to the user it belongs to. */
  users = new Map<string, Row>([["Bearer user-token", { id: USER, email: "a@example.test" }]])
  /** The key a person connected in Studio, as the server answers for it. 404 is a project with none. */
  connection: Answer = [404, { code: "no_connection" }]
  private failures: { match: string; answer: Answer; times: number }[] = []
  private replays = new Map<string, Row>()
  private made = 0

  fail(match: string, status = 400, message = "amount too small", times = 1): void {
    this.failures.push({ match, answer: [status, { error: { message } }], times })
  }

  /** Stripe has no such record as the one sent in `param`. */
  failMissing(path: string, param: string): void {
    const error = { code: "resource_missing", param, message: "No such record" }
    this.failures.push({ match: `/v1/${path}`, answer: [400, { error }], times: 1 })
  }

  /** Every call but the one that asks the server for the key. */
  get asked(): Call[] {
    return this.calls.filter((call) => call.url.pathname !== KEY_PATH)
  }

  /** Calls to Stripe, as "POST prices/price_1". */
  stripeCalls(): string[] {
    return this.calls
      .filter((call) => call.url.pathname.startsWith("/v1/"))
      .map((call) => `${call.method} ${call.url.pathname.slice(4)}`)
  }

  sent(path: string): Record<string, string> {
    const posted = this.calls.filter((made) => made.method === "POST" && made.url.pathname === `/v1/${path}`)
    const call = posted.at(-1)
    if (call === undefined) throw new Error(`nothing was posted to ${path}`)
    return call.form
  }

  rows(table: string): Row[] {
    return (this.tables[table] ??= [])
  }

  readonly fetch = async (input: string | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input)
    const body = String(init.body ?? "")
    const headers = new Headers(init.headers)
    const form = Object.fromEntries(new URLSearchParams(body))
    const call = { method: init.method ?? "GET", url, headers, body, form, signal: init.signal ?? null }
    this.calls.push(call)
    const [status, answer] = this.answer(call)
    return Response.json(answer, { status })
  }

  private answer(call: Call): Answer {
    const { pathname } = call.url
    if (pathname === KEY_PATH) return this.connection
    const failure = this.failures.find((f) => f.times > 0 && `${call.method} ${pathname}`.includes(f.match))
    if (failure !== undefined) {
      failure.times -= 1
      return failure.answer
    }
    if (pathname.startsWith("/rest/v1/")) return [200, this.rest(call, pathname.slice(9))]
    if (pathname === "/auth/v1/user") {
      const user = this.users.get(call.headers.get("authorization") ?? "")
      return user === undefined ? [401, {}] : [200, user]
    }
    return this.stripe(call, pathname.slice(4))
  }

  private stripe(call: Call, path: string): Answer {
    if (call.method === "GET") return this.fetched(call, path)
    if (call.method === "DELETE") return this.records.delete(path) ? [200, { deleted: true }] : NOT_FOUND
    const prefix = PREFIX[path]
    if (prefix === undefined) return [200, { ...call.form, id: path.split("/").at(-1) }]
    const replay = call.headers.get("idempotency-key")
    const earlier = replay === null ? undefined : this.replays.get(replay)
    if (earlier !== undefined) return [200, earlier]
    const id = `${prefix}_${++this.made}`
    const made = { ...call.form, id, url: `https://stripe.test/${id}` }
    if (replay !== null) this.replays.set(replay, made)
    return [200, made]
  }

  private fetched(call: Call, path: string): Answer {
    const isList = path === "checkout/sessions" || path === "disputes"
    const all = this.lists[path]
    if (all !== undefined) return [200, listed(all, call.url.searchParams)]
    const found = this.records.get(isList ? `${path}${call.url.search}` : path)
    if (found !== undefined) return [200, found]
    return path === "promotion_codes" ? [200, { data: [] }] : NOT_FOUND
  }

  private rest(call: Call, table: string): Row[] {
    const rows = this.rows(table)
    const conflict = call.url.searchParams.get("on_conflict")
    if (call.method === "POST") {
      const row: Row = { id: `row_${rows.length + 1}`, ...record(JSON.parse(call.body)) }
      if (conflict !== null && rows.some((held) => held[conflict] === row[conflict])) return []
      rows.push(row)
      return [row]
    }
    const found = rows.filter((row) => matches(row, call.url.searchParams))
    // The owner rule: a user's own token sees only their rows.
    const owner = this.users.get(call.headers.get("authorization") ?? "")
    const seen = owner === undefined ? found : found.filter((row) => row["user_id"] === owner["id"])
    if (call.method === "PATCH") for (const row of seen) Object.assign(row, JSON.parse(call.body))
    return seen
  }
}

function matches(row: Row, params: URLSearchParams): boolean {
  return [...params].every(([column, rule]) => {
    if (["select", "on_conflict", "limit", "order"].includes(column)) return true
    if (rule.startsWith("eq.")) return String(row[column]) === rule.slice(3)
    if (rule.startsWith("neq.")) return String(row[column]) !== rule.slice(4)
    if (rule.startsWith("gt.")) return String(row[column]) > rule.slice(3)
    if (rule.startsWith("like.")) return String(row[column]).startsWith(rule.slice(5, -1))
    if (rule === "is.null") return (row[column] ?? null) === null
    if (rule.startsWith("lt.")) return String(row[column]) < rule.slice(3)
    if (rule === "is.true") return row[column] === true
    if (rule === "is.false") return row[column] === false
    if (rule === "not.is.null") return row[column] !== null && row[column] !== undefined
    throw new Error(`the fake does not know ${rule}`)
  })
}

export function start(): Fake {
  const fake = new Fake()
  vi.stubGlobal("fetch", fake.fetch)
  return fake
}

export function context(env: Record<string, string | undefined> = {}): FunctionContext {
  return {
    url: "http://api",
    anonKey: "anon-key",
    serviceRoleKey: "service-key",
    env: { STRIPE_SECRET_KEY: KEY, SITE_ADDRESS: "https://shop.test", ...env },
  }
}

export function post(body: unknown, token: string | null = "user-token"): Request {
  return new Request("http://api/functions/v1/x", {
    method: "POST",
    ...(token !== null && { headers: { authorization: `Bearer ${token}` } }),
    body: JSON.stringify(body),
  })
}
