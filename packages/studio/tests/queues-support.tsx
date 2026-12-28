import { vi } from "vitest"

/**
 * A project that answers the Queues views from fixed rows: the SQL proxy, the `queues` functions
 * through PostgREST, and the runs API. Everything sent is collected, so a test can say what was asked.
 */

export const QUEUES_PROXY = "http://localhost:8000/studio/proxy"

const CONFIG = [
  {
    queue: "send_welcome", partitions: 4, attempts: 5, visibility_seconds: "30", retention_seconds: "604800",
    handler: { function: "send-welcome", batch: 10, timeout: 30000 }, readable: true,
  },
  { queue: "resize", partitions: 1, attempts: 3, visibility_seconds: "120", retention_seconds: "86400", handler: null, readable: true },
]

const STATS = [
  { queue: "send_welcome", available: 41, acquired: 2, delayed: 1, dead: 3, oldest_available_age: "01:02:03.5", handler: CONFIG[0]?.handler },
  { queue: "resize", available: 0, acquired: 0, delayed: 0, dead: 0, oldest_available_age: null, handler: null },
]

const MESSAGES = [
  { id: null, state: "delayed", attempt: 0, returns_at: "2026-12-27 11:00:00+00", sent_at: null, message: { userId: "u-9" } },
  { id: "2:418", state: "received", attempt: 2, returns_at: "2026-12-27 10:00:30+00", sent_at: "2026-12-27 10:00:00+00", message: { userId: "u-1", locale: "en" } },
  { id: "0:7", state: "waiting", attempt: 0, returns_at: null, sent_at: "2026-12-27 09:59:00+00", message: { userId: "u-2" } },
]

const DEAD = [
  { id: "1:5", reason: "bad address", attempts: 5, died_at: "2026-12-27 08:00:00+00", gone: false, message: { userId: "d-1" } },
  { id: "1:6", reason: "delivery limit reached", attempts: 5, died_at: "2026-12-27 07:00:00+00", gone: false, message: { userId: "d-2" } },
  { id: "3:9", reason: "missing", attempts: 0, died_at: "2026-12-27 06:00:00+00", gone: true, message: null },
]

const RUN = {
  id: 7, jobName: "queue:send_welcome", trigger: "queue", status: "ok", startedAt: "2026-12-27T10:00:00Z",
  finishedAt: "2026-12-27T10:00:01Z", durationMs: 900,
  detail: { ids: ["2:416", "2:417", "2:418"], acked: 2, retried: 1, dead: 0 },
}

export interface Rpc {
  fn: string
  args: Record<string, unknown>
  profile: string | null
  actingMode: string | null
}

export interface QueuesBackend {
  /** Answer as a database with no `queues` schema. */
  noSchema?: boolean
  /** Answer as a push that declared no queue, or a database without pg_topics. */
  noQueues?: boolean
  /** Answer as a role that row level security hides the share group from. */
  unreadable?: boolean
  /** The Studio permissions the server reports. */
  permissions?: Record<string, boolean>
  /** Functions of the `queues` schema that refuse. */
  refuses?: string[]
  queries: string[]
  rpcs: Rpc[]
  introspected: string[]
}

export function newQueuesBackend(over: Partial<QueuesBackend> = {}): QueuesBackend {
  return { queries: [], rpcs: [], introspected: [], ...over }
}

const ALL_PERMISSIONS = { read: true, write: true, sqlEditor: true, schemaView: true, administer: true, elevatedSql: true }

function bodyOf(init: RequestInit | undefined): Record<string, unknown> {
  const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : {}
  return typeof body === "object" && body !== null ? { ...body } : {}
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : []
}

/** Dead ids, less the ones a delete or requeue has removed. */
function deadRows(backend: QueuesBackend): typeof DEAD {
  const gone = backend.rpcs.flatMap((call) => {
    if (call.fn === "requeue") return [String(call.args["id"])]
    return call.fn === "delete_dead" ? strings(call.args["ids"]) : []
  })
  return DEAD.filter((row) => !gone.includes(row.id))
}

/** Which fixture answers a query. Order matters: the more specific reads come first. */
function rowsFor(query: string, backend: QueuesBackend): Record<string, unknown>[] {
  if (query.includes("FROM queues.config")) {
    return backend.noQueues === true ? [] : CONFIG.map((row) => ({ ...row, readable: backend.unreadable !== true }))
  }
  if (query.includes("max(archived_at)")) return [{ total: String(deadRows(backend).length), newest: "2026-12-27 08:00:00+00" }]
  if (query.includes("topic.share_dead")) return deadRows(backend)
  if (query.includes("topic.scheduled")) return MESSAGES
  return []
}

function sqlAnswer(query: string, backend: QueuesBackend): Response {
  backend.queries.push(query)
  // The existence probe never errors: to_regclass returns NULL for a missing table. A project with
  // no queues schema answers it with present=false, and the config read is never sent.
  if (query.includes("AS present")) {
    return Response.json({ rows: [{ present: backend.noSchema !== true }], rowCount: 1 })
  }
  if (backend.noSchema === true) {
    return Response.json({ error: 'relation "queues.config" does not exist (SQLSTATE 42P01)' }, { status: 400 })
  }
  const rows = rowsFor(query, backend)
  return Response.json({ rows, rowCount: rows.length })
}

function rpcAnswer(fn: string, init: RequestInit | undefined, backend: QueuesBackend): Response {
  const headers = new Headers(init?.headers)
  backend.rpcs.push({ fn, args: bodyOf(init), profile: headers.get("Content-Profile"), actingMode: headers.get("X-Supatype-Acting-Mode") })
  if (backend.refuses?.includes(fn) === true) return Response.json({ code: "42501", message: `permission denied for function ${fn}` }, { status: 403 })
  if (fn === "stats") return Response.json(STATS)
  if (fn === "delete_dead") return Response.json(strings(bodyOf(init)["ids"]).length)
  return new Response(null, { status: 204 })
}

function introspectAnswer(init: RequestInit | undefined, backend: QueuesBackend): Response {
  const params = bodyOf(init)["params"]
  if (typeof params === "object" && params !== null && "schema" in params) backend.introspected.push(String(params.schema))
  return Response.json({ rows: [], rowCount: 0 })
}

function answer(path: string, init: RequestInit | undefined, backend: QueuesBackend): Response {
  if (path.endsWith("/studio/auth/verify")) {
    return Response.json({ role: "developer", mode: "elevated", canElevate: true, permissions: backend.permissions ?? ALL_PERMISSIONS })
  }
  if (path.endsWith("/metadata/introspect")) return introspectAnswer(init, backend)
  if (path.endsWith("/metadata")) return Response.json({ rows: [{ schema_name: "public" }, { schema_name: "queues" }], rowCount: 2 })
  if (path.endsWith("/sql")) return sqlAnswer(String(bodyOf(init)["query"] ?? ""), backend)
  const rpc = /\/rest\/v1\/rpc\/(stats|requeue|delete_dead)$/.exec(path)
  if (rpc !== null) return rpcAnswer(rpc[1] ?? "", init, backend)
  if (/\/admin\/v1\/schedules\/[^/]+\/runs$/.test(path)) return Response.json({ runs: path.includes("send_welcome") ? [RUN] : [] })
  if (path.endsWith("/admin/v1/schedules")) return Response.json({ leader: true, jobs: [] })
  return Response.json([])
}

/** Installs the backend as the global fetch; the caller restores it with `vi.unstubAllGlobals`. */
export function stubQueuesBackend(backend: QueuesBackend): void {
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => answer(new URL(String(url)).pathname, init, backend))
}
