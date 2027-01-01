import { vi } from "vitest"
import type { DraftModel } from "../src/lib/waiting-changes.js"
import { isJsonObject, safeParseJson } from "../src/lib/json.js"
import { testClient, testField, testModel } from "./support.js"

/** A REST stub holding version rows, and the builders the "Publish changes" suites share. */

export const PROXY = "http://localhost:8000/studio/proxy"
export const CLIENT = testClient({ url: PROXY, token: "t", retry: false })
export const AT = "2026-10-15T15:49:00Z"
export const ENGLISH = { codes: ["en"], current: "en", default: "en" }

export type Row = Record<string, unknown>

export function draftModel(over: Partial<DraftModel> = {}): DraftModel {
  return {
    ...testModel({ fields: [testField({ name: "title" })], listColumns: ["id", "title"] }),
    versions: { drafts: true, keep: 20, versionsTable: "posts_versions", localizedColumns: [] },
    ...over,
  }
}

export const PAGE: DraftModel = draftModel({
  name: "page",
  label: "Page",
  labelPlural: "Pages",
  tableName: "pages",
  versions: { drafts: true, keep: 20, versionsTable: "pages_versions", localizedColumns: [] },
})

/** Version `n` of record `id`, never published unless `over` says so. */
export function version(id: string, n: number, over: Row = {}): Row {
  return {
    record_id: id,
    version: n,
    status: "draft",
    created_at: `2026-10-${String(10 + n).padStart(2, "0")}T10:00:00Z`,
    data: { title: `${id} v${String(n)}` },
    published_locales: {},
    scheduled_locales: {},
    ...over,
  }
}

export const live = (id: string, n: number, over: Row = {}): Row =>
  version(id, n, { status: "published", published_locales: { "*": AT }, ...over })

export interface Served {
  /** Version rows by table. A table left out answers with a refusal. */
  tables: Record<string, Row[]>
  role?: { seesDrafts: boolean; write: boolean }
  /** RPCs refused, by record id. */
  refusals?: Record<string, string>
  /** Holds every publish until it resolves. */
  gate?: Promise<void>
}

export interface Sent {
  publishes: Row[]
  reads: URL[]
  /** The most publishes in flight at once. */
  peak: number
}

/** The rows a read asks for: its `eq`, `gt`, `in` and `or` filters, its limit, and only its columns. */
function answer(rows: Row[], params: URLSearchParams): Row[] {
  let found = [...rows]
  for (const [column, filter] of params) {
    if (["select", "order", "limit", "or"].includes(column)) continue
    const [op = "", ...rest] = filter.split(".")
    const value = rest.join(".")
    if (op === "eq") found = found.filter((r) => String(r[column]) === value)
    if (op === "gt") found = found.filter((r) => Number(r[column]) > Number(value))
    if (op === "in") found = found.filter((r) => value.replace(/[()"]/g, "").split(",").includes(String(r[column])))
  }
  const or = params.get("or")
  if (or !== null) {
    const terms = [...or.matchAll(/and\(([^)]*)\)/g)].map((m) => (m[1] ?? "").split(","))
    found = found.filter((r) => terms.some((term) => term.every((t) => {
      const [column = "", , value = ""] = t.split(".")
      return String(r[column]) === value.replaceAll("\"", "")
    })))
  }
  const columns = (params.get("select") ?? "").split(",")
  const limit = Number(params.get("limit") ?? found.length)
  return found.slice(0, limit).map((r) => Object.fromEntries(columns.map((c) => [c, r[c]])))
}

function bodyOf(init: RequestInit | undefined): Row {
  const body = typeof init?.body === "string" ? safeParseJson(init.body) : null
  return isJsonObject(body) ? body : {}
}

export function serveVersions(served: Served): Sent {
  const sent: Sent = { publishes: [], reads: [], peak: 0 }
  let flying = 0
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
    if (url.pathname.endsWith("/studio/auth/verify")) {
      const role = served.role ?? { seesDrafts: true, write: true }
      return Response.json({ role: "editor", seesDrafts: role.seesDrafts, permissions: { write: role.write } })
    }
    if (url.pathname.includes("/rpc/") && !url.pathname.endsWith("/publish")) return Response.json({})
    if (url.pathname.endsWith("/rpc/publish")) {
      const body = bodyOf(init)
      sent.publishes.push(body)
      sent.peak = Math.max(sent.peak, ++flying)
      await served.gate
      await Promise.resolve()
      flying -= 1
      const refusal = served.refusals?.[String(body["record_id"])]
      return refusal === undefined ? Response.json({}) : Response.json({ code: "42501", message: refusal }, { status: 403 })
    }
    sent.reads.push(url)
    const rows = served.tables[url.pathname.split("/").at(-1) ?? ""]
    return rows === undefined ? Response.json({ message: "permission denied" }, { status: 403 }) : Response.json(answer(rows, url.searchParams))
  })
  return sent
}
