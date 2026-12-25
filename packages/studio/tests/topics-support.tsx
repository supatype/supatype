import { vi } from "vitest"

/**
 * A project proxy that answers the Topics views' reads from fixed rows, chosen by what the query
 * reads. `queries` collects every SQL text sent, so a test can say what was asked.
 */

export const TOPICS_PROXY = "http://localhost:8000/studio/proxy"

const OVERVIEW = [
  { schema_name: "topics", topic: "order_events_q", band_count: 4, retention_seconds: "604800", min_durability: "durable", backlog: "40", group_count: "2", synced: true },
  { schema_name: "topics", topic: "audit_log_q", band_count: 1, retention_seconds: "2592000", min_durability: "relaxed", backlog: "0", group_count: "0", synced: false },
]

const HEALTH = [
  { schema_name: "topics", topic: "order_events_q", backlog_age_seconds: "0.2", headroom_seconds: "172800", listener_bound: true, duplicate: false, syncrep_waiting: false, ok: true },
  { schema_name: "topics", topic: "audit_log_q", backlog_age_seconds: "9", headroom_seconds: "172800", listener_bound: false, duplicate: false, syncrep_waiting: false, ok: false },
]

/** What a stalled sync reports in the three columns `topic.health()` gains: when, at which offset, and why. */
const STALL = { sync_stalled_since: "2026-12-21 09:00:00+00", sync_stalled_at_offset: "42", sync_stalled_error: "canceling statement due to lock timeout" }
const NOT_STALLED = { sync_stalled_since: null, sync_stalled_at_offset: null, sync_stalled_error: null }

const ERROR_ROWS = [
  { band: 1, log_offset: "7", key: "order-9", value: { orderId: "order-9", total: "ten" }, error: 'invalid input syntax for type numeric: "ten"', failed_at: "2026-12-21 08:00:00+00" },
  { band: 0, log_offset: "3", key: "order-2", value: { orderId: "order-2" }, error: 'null value in column "total" violates not-null constraint', failed_at: "2026-12-21 07:00:00+00" },
]

const ACTIVITY = { recent_count: "60", oldest_unread_seconds: "3720" }

const PARTITIONS = [
  { partition: "order_events_q_p20261220000000", bound: "FOR VALUES FROM ('2026-12-20 00:00:00+00') TO ('2026-12-21 00:00:00+00')", retention_seconds: "604800" },
]

const EVENTS = [
  { band: 2, log_offset: "17", key: "order-1", value: { orderId: "order-1", status: "paid", total: 10 }, headers: null, published_at: "2026-12-20 10:00:00+00" },
]

const OFFSETS = [
  { schema_name: "topics", topic: "order_events_q", group_name: "fulfilment", band: 0, committed_offset: "12", next_offset: "15", lag: "3" },
  { schema_name: "topics", topic: "order_events_q", group_name: "fulfilment", band: 1, committed_offset: "30", next_offset: "67", lag: "37" },
  { schema_name: "topics", topic: "order_events_q", group_name: "billing", band: 0, committed_offset: "15", next_offset: "15", lag: "0" },
]

const LEASES = [{ topic: "order-events", group_name: "fulfilment", holder: "worker-7", expires_in_seconds: "25" }]

const MEMBERS = [{ group_name: "billing", state: "Stable", members: "2" }]

/** The health rows as the backend's extension reports them: an older one has no stall columns at all. */
function healthFor(backend: TopicsBackend): Record<string, unknown>[] {
  if (backend.oldHealth === true) return HEALTH
  return HEALTH.map((row) => {
    const stalled = backend.stalled === true && row["topic"] === "order_events_q"
    return stalled ? { ...row, ...STALL, ok: false } : { ...row, ...NOT_STALLED }
  })
}

/** Which fixture answers a query. Order matters: the more specific reads come first. */
function rowsFor(query: string, backend: TopicsBackend): Record<string, unknown>[] {
  if (query.includes("topic.retry_errors")) return [{ retried: "1", failed: "1" }]
  if (query.includes("order_events_qe") && query.includes("count(*)")) return [{ total: String(ERROR_ROWS.length) }]
  if (query.includes("order_events_qe")) return ERROR_ROWS
  if (query.includes("topic.health()")) return healthFor(backend)
  if (query.includes("recent_count")) return [ACTIVITY]
  if (query.includes("pg_inherits")) return PARTITIONS
  if (query.includes("count(*) AS total FROM topic.topic_config")) return [{ total: String(OVERVIEW.length) }]
  if (query.includes("count(*) AS total")) return [{ total: "1" }]
  if (query.includes("ORDER BY published_at DESC")) return EVENTS
  if (query.includes("topic.topic_offsets o")) return OFFSETS
  if (query.includes("topic.topic_groups g")) return MEMBERS
  if (query.includes("leases")) return LEASES
  if (query.includes("topic.topic_config c")) return backend.noSync === true ? OVERVIEW.map((row) => ({ ...row, synced: false })) : OVERVIEW
  return []
}

/** A project with pg_topics installed and no topic declared: every read is empty, and the count says 0. */
function emptyRowsFor(query: string): Record<string, unknown>[] {
  return query.includes("count(*) AS total FROM topic.topic_config") ? [{ total: "0" }] : []
}

export interface TopicsBackend {
  /** Answer every read as a project that has no pg_topics installed. */
  extensionMissing?: boolean
  /** Answer the overview with no topics. */
  noTopics?: boolean
  /** Answer health as a sync that has stalled on order_events. */
  stalled?: boolean
  /** Answer health as an extension from before the stall columns existed. */
  oldHealth?: boolean
  /** Answer the overview with topics but none of them synced to a table. */
  noSync?: boolean
  /** Schemas the metadata catalogue lists. */
  schemas?: string[]
  /** What the database connection route answers; absent, it answers as every other unknown path does. */
  connection?: Record<string, unknown>
  /** What Cloud's retry route refuses with; absent, it retries. */
  retryRefusal?: string
  /** The topics Cloud's retry route was asked to retry, in order. */
  retried: string[]
  /** The SQL texts received, in order. */
  queries: string[]
  /** The schemas the introspect route was asked about, in order. */
  introspected: string[]
}

function sqlBody(init: RequestInit | undefined): string {
  const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : {}
  if (typeof body === "object" && body !== null && "query" in body && typeof body.query === "string") return body.query
  return ""
}

/** Installs the backend as the global fetch; the caller restores it with `vi.unstubAllGlobals`. */
export function stubTopicsBackend(backend: TopicsBackend): void {
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = new URL(String(url)).pathname
    if (path.endsWith("/studio/auth/verify")) {
      return Response.json({
        role: "developer", mode: "self", canElevate: false,
        permissions: { sqlEditor: true, schemaView: true, administer: true, realtimeInspect: true },
      })
    }
    if (path.endsWith("/admin/v1/database/connection") && backend.connection !== undefined) {
      return Response.json(backend.connection)
    }
    if (path.endsWith("/metadata/introspect")) {
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : {}
      const params = typeof body === "object" && body !== null && "params" in body ? body.params : null
      if (typeof params === "object" && params !== null && "schema" in params) backend.introspected.push(String(params.schema))
      return Response.json({ rows: [], rowCount: 0 })
    }
    if (path.endsWith("/metadata")) {
      const rows = (backend.schemas ?? ["public"]).map((schema_name) => ({ schema_name }))
      return Response.json({ rows, rowCount: rows.length })
    }
    if (path.endsWith("/studio-admin/topics/retry")) {
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : {}
      if (typeof body === "object" && body !== null && "topic" in body) backend.retried.push(String(body.topic))
      if (backend.retryRefusal !== undefined) return Response.json({ error: "sql_error", message: backend.retryRefusal }, { status: 400 })
      return Response.json({ rows: [{ retried: 3, failed: 2 }], rowCount: 1 })
    }
    if (path.endsWith("/sql")) {
      const query = sqlBody(init)
      backend.queries.push(query)
      if (backend.extensionMissing === true) {
        return Response.json({ error: 'relation "topic.topic_config" does not exist (SQLSTATE 42P01)' }, { status: 400 })
      }
      const rows = backend.noTopics === true ? emptyRowsFor(query) : rowsFor(query, backend)
      return Response.json({ rows, rowCount: rows.length })
    }
    return Response.json([])
  })
}

export function newBackend(over: Partial<TopicsBackend> = {}): TopicsBackend {
  return { queries: [], introspected: [], retried: [], ...over }
}
