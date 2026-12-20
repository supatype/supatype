import { vi } from "vitest"

/**
 * A project proxy that answers the Topics views' reads from fixed rows, chosen by what the query
 * reads. `queries` collects every SQL text sent, so a test can say what was asked.
 */

export const TOPICS_PROXY = "http://localhost:8000/studio/proxy"

const OVERVIEW = [
  { schema_name: "topics", topic: "order_events_q", band_count: 4, retention_seconds: "604800", min_durability: "durable", backlog: "40", group_count: "2" },
  { schema_name: "topics", topic: "audit_log_q", band_count: 1, retention_seconds: "2592000", min_durability: "relaxed", backlog: "0", group_count: "0" },
]

const HEALTH = [
  { schema_name: "topics", topic: "order_events_q", backlog_age_seconds: "0.2", headroom_seconds: "172800", listener_bound: true, duplicate: false, syncrep_waiting: false, ok: true },
  { schema_name: "topics", topic: "audit_log_q", backlog_age_seconds: "9", headroom_seconds: "172800", listener_bound: false, duplicate: false, syncrep_waiting: false, ok: false },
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

/** Which fixture answers a query. Order matters: the more specific reads come first. */
function rowsFor(query: string): Record<string, unknown>[] {
  if (query.includes("topic.health()")) return HEALTH
  if (query.includes("recent_count")) return [ACTIVITY]
  if (query.includes("pg_inherits")) return PARTITIONS
  if (query.includes("count(*) AS total FROM topic.topic_config")) return [{ total: String(OVERVIEW.length) }]
  if (query.includes("count(*) AS total")) return [{ total: "1" }]
  if (query.includes("ORDER BY published_at DESC")) return EVENTS
  if (query.includes("topic.topic_offsets o")) return OFFSETS
  if (query.includes("topic.topic_groups g")) return MEMBERS
  if (query.includes("leases")) return LEASES
  if (query.includes("topic.topic_config c")) return OVERVIEW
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
  /** Schemas the metadata catalogue lists. */
  schemas?: string[]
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
    if (path.endsWith("/sql")) {
      const query = sqlBody(init)
      backend.queries.push(query)
      if (backend.extensionMissing === true) {
        return Response.json({ error: 'relation "topic.topic_config" does not exist (SQLSTATE 42P01)' }, { status: 400 })
      }
      const rows = backend.noTopics === true ? emptyRowsFor(query) : rowsFor(query)
      return Response.json({ rows, rowCount: rows.length })
    }
    return Response.json([])
  })
}

export function newBackend(over: Partial<TopicsBackend> = {}): TopicsBackend {
  return { queries: [], introspected: [], ...over }
}
