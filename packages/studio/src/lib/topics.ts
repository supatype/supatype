/**
 * Topics, as Studio reads them: the queue tables a schema's `Topic<...>` declarations create and the
 * `topic` schema pg_topics keeps beside them.
 *
 * Studio reads these through the project's SQL proxy, so every query here is a SELECT and every name
 * it writes into SQL is quoted. The rows arrive as whatever the proxy decoded (numbers may be text),
 * so each mapper converts rather than assumes.
 *
 * Offsets: `topic_offsets.committed_offset` is the next offset a group will read (`topics.commit`
 * stores the position it is given), so lag is `next_offset - committed_offset`, as `topic.consumer_lag`
 * has it, and a group that has committed nothing sits at -1.
 */

import { qualifiedName } from "./sql-identifier.js"

// --- Names ---

/** The schema the generated queue tables live in (D7). */
export const TOPICS_SCHEMA = "topics"

/** pg_topics names its own sync groups with this prefix; they are plumbing, not consumers. */
const SYNC_GROUP_LIKE = String.raw`\_\_pg\_topics\_sync:%`

/** pg_topics requires a queue table's name to end in `_q`. */
const QUEUE_SUFFIX = "_q"

/** The name a topic is shown by: the table name without pg_topics' `_q` suffix. */
export function displayTopic(table: string): string {
  return table.endsWith(QUEUE_SUFFIX) && table.length > QUEUE_SUFFIX.length ? table.slice(0, -QUEUE_SUFFIX.length) : table
}

/**
 * The key two spellings of one topic share: `order-events` (a declaration, a lease) and
 * `order_events_q` (the queue table).
 */
export function topicKey(name: string): string {
  return displayTopic(name.toLowerCase().replaceAll("-", "_"))
}

/** A string as a SQL literal. */
export function literal(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

/** `schema.table` as a SQL name, each part quoted. */
export function queueTable(schema: string, table: string): string {
  return qualifiedName(schema, table)
}

// --- Reading a row ---

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function str(value: unknown): string {
  return typeof value === "string" ? value : value === null || value === undefined ? "" : String(value)
}

function flag(value: unknown): boolean {
  return value === true || value === "t" || value === "true"
}

// --- Overview ---

/** One topic: what it was created with, and how far behind its slowest group is. */
export interface TopicSummary {
  schema: string
  table: string
  bands: number
  retentionSeconds: number
  durability: string
  /** Events the slowest group has yet to read; 0 with no group. */
  backlog: number
  groupCount: number
  /** Whether the topic keeps a typed table in sync, and so has an error table. */
  synced: boolean
}

export const OVERVIEW_SQL = `SELECT c.schema_name, c.topic, c.band_count,
  extract(epoch FROM c.retention_interval) AS retention_seconds,
  c.min_durability,
  coalesce(l.backlog, 0) AS backlog,
  coalesce(l.group_count, 0) AS group_count,
  c.sync_table IS NOT NULL AS synced
FROM topic.topic_config c
LEFT JOIN (
  SELECT schema_name, topic, max(total) AS backlog, count(*) AS group_count
  FROM (
    SELECT schema_name, topic, group_name, sum(lag) AS total
    FROM topic.consumer_lag
    WHERE group_name NOT LIKE ${literal(SYNC_GROUP_LIKE)}
    GROUP BY schema_name, topic, group_name
  ) g
  GROUP BY schema_name, topic
) l ON l.schema_name = c.schema_name AND l.topic = c.topic
ORDER BY c.schema_name, c.topic`

export function mapSummary(row: Record<string, unknown>): TopicSummary {
  return {
    schema: str(row["schema_name"]),
    table: str(row["topic"]),
    bands: num(row["band_count"]) ?? 0,
    retentionSeconds: num(row["retention_seconds"]) ?? 0,
    durability: str(row["min_durability"]),
    backlog: num(row["backlog"]) ?? 0,
    groupCount: num(row["group_count"]) ?? 0,
    synced: flag(row["synced"]),
  }
}

/** What reading one topic's queue table adds: its recent publish rate and its oldest unread event. */
export interface TopicActivity {
  /** Events published in the last {@link RATE_WINDOW_MINUTES} minutes. */
  recentCount: number
  /** Age of the oldest event some group has not read, or null when every group is caught up or none exists. */
  oldestUnreadSeconds: number | null
}

export const RATE_WINDOW_MINUTES = 5

export function activitySql(summary: Pick<TopicSummary, "schema" | "table">): string {
  const table = queueTable(summary.schema, summary.table)
  return `SELECT
  (SELECT count(*) FROM ${table} WHERE published_at > now() - interval '${RATE_WINDOW_MINUTES} minutes') AS recent_count,
  extract(epoch FROM now() - (
    SELECT min(q.published_at) FROM ${table} q
    JOIN (
      SELECT band, greatest(min(committed_offset), 0) AS from_offset
      FROM topic.topic_offsets
      WHERE schema_name = ${literal(summary.schema)} AND topic = ${literal(summary.table)}
        AND group_name NOT LIKE ${literal(SYNC_GROUP_LIKE)}
      GROUP BY band
    ) m ON m.band = q.band AND q.log_offset >= m.from_offset
  )) AS oldest_unread_seconds`
}

export function mapActivity(row: Record<string, unknown> | undefined): TopicActivity {
  return { recentCount: num(row?.["recent_count"]) ?? 0, oldestUnreadSeconds: num(row?.["oldest_unread_seconds"]) }
}

/** Events per minute over the rate window. */
export function publishPerMinute(activity: TopicActivity): number {
  return activity.recentCount / RATE_WINDOW_MINUTES
}

// --- Health ---

/** A sync the worker cannot get past: since when, at which offset, and the error it keeps hitting. */
export interface SyncStall {
  since: string
  atOffset: number | null
  error: string
}

/** One row of `topic.health()`. */
export interface TopicHealth {
  schema: string
  table: string
  backlogAgeSeconds: number | null
  headroomSeconds: number | null
  listenerBound: boolean
  duplicate: boolean
  syncrepWaiting: boolean
  /** Null when the sync runs, and on an extension that does not report stalls. */
  stall: SyncStall | null
  ok: boolean
}

/**
 * `h.*` and not a column list: the stall columns are new, and naming them would fail the whole read
 * on an extension that lacks them. `mapHealth` reads them when they are there.
 */
export const HEALTH_SQL = `SELECT h.*,
  extract(epoch FROM h.backlog_age) AS backlog_age_seconds,
  extract(epoch FROM h.partition_headroom) AS headroom_seconds
FROM topic.health() h
ORDER BY h.schema_name, h.topic`

function mapStall(row: Record<string, unknown>): SyncStall | null {
  const since = row["sync_stalled_since"]
  if (since === null || since === undefined) return null
  return { since: str(since), atOffset: num(row["sync_stalled_at_offset"]), error: str(row["sync_stalled_error"]) }
}

export function mapHealth(row: Record<string, unknown>): TopicHealth {
  return {
    schema: str(row["schema_name"]),
    table: str(row["topic"]),
    backlogAgeSeconds: num(row["backlog_age_seconds"]),
    headroomSeconds: num(row["headroom_seconds"]),
    listenerBound: flag(row["listener_bound"]),
    duplicate: flag(row["duplicate"]),
    syncrepWaiting: flag(row["syncrep_waiting"]),
    stall: mapStall(row),
    ok: flag(row["ok"]),
  }
}

export function stallText({ since, atOffset, error }: SyncStall): string {
  const where = atOffset === null ? "" : ` at offset ${atOffset}`
  return `Sync stalled${where} since ${since}: ${error}`
}

/** Why a topic is not ok, in words; one line per failing check. */
export function healthProblems(health: TopicHealth): string[] {
  if (health.ok) return []
  const problems: string[] = []
  if (!health.listenerBound) problems.push("The stamper is not listening")
  if (health.duplicate) problems.push("Duplicate offsets found")
  if (health.syncrepWaiting) problems.push("Commits are waiting on synchronous replicas")
  if (health.stall !== null) problems.push(stallText(health.stall))
  if ((health.headroomSeconds ?? 0) < 86_400) problems.push("Partition headroom is low")
  if (problems.length === 0) problems.push("Stamping is behind")
  return problems
}

export function unhealthy(rows: readonly TopicHealth[]): TopicHealth[] {
  return rows.filter((row) => !row.ok)
}

// --- Sync errors ---

export const SYNC_ERRORS_PAGE_SIZE = 25

/** The error table pg_topics keeps beside a synced queue table: its name plus `e`. */
function errorTable(topic: Pick<TopicSummary, "schema" | "table">): string {
  return queueTable(topic.schema, `${topic.table}e`)
}

export function syncErrorCountSql(topic: Pick<TopicSummary, "schema" | "table">): string {
  return `SELECT count(*) AS total FROM ${errorTable(topic)}`
}

export function syncErrorsSql(topic: Pick<TopicSummary, "schema" | "table">, page: number): string {
  return `SELECT band, log_offset, key, value, error, failed_at FROM ${errorTable(topic)} ORDER BY failed_at DESC, band, log_offset LIMIT ${SYNC_ERRORS_PAGE_SIZE} OFFSET ${page * SYNC_ERRORS_PAGE_SIZE}`
}

/** A topic as pg_topics' functions name it: its queue table, as `schema.table`. */
export function topicName(topic: Pick<TopicSummary, "schema" | "table">): string {
  return `${topic.schema}.${topic.table}`
}

/** pg_topics retries the 50 oldest failed records per call. */
export function retryErrorsSql(topic: Pick<TopicSummary, "schema" | "table">): string {
  return `SELECT retried, failed FROM topic.retry_errors(${literal(topicName(topic))})`
}

export interface SyncError {
  band: number
  offset: number
  key: string | null
  value: unknown
  error: string
  failedAt: string
}

export function mapSyncError(row: Record<string, unknown>): SyncError {
  return {
    band: num(row["band"]) ?? 0,
    offset: num(row["log_offset"]) ?? 0,
    key: row["key"] === null || row["key"] === undefined ? null : str(row["key"]),
    value: jsonColumn(row["value"]),
    error: str(row["error"]),
    failedAt: str(row["failed_at"]),
  }
}

export interface RetryOutcome {
  retried: number
  failed: number
}

export function mapRetry(row: Record<string, unknown> | undefined): RetryOutcome {
  return { retried: num(row?.["retried"]) ?? 0, failed: num(row?.["failed"]) ?? 0 }
}

// --- Events ---

export const EVENTS_PAGE_SIZE = 25

/** What the Events view narrows by; an empty string is "no filter". */
export interface EventFilters {
  key: string
  band: string
  /** Show events at this offset or later. */
  fromOffset: string
  /** A `datetime-local` value, read as UTC. */
  since: string
}

export const NO_EVENT_FILTERS: EventFilters = { key: "", band: "", fromOffset: "", since: "" }

const WHOLE_NUMBER = /^\d{1,15}$/
const LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/

/** The WHERE conditions for `filters`; a value that is not a number or a time is left out. */
export function eventConditions(filters: EventFilters): string[] {
  const conditions: string[] = []
  const key = filters.key.trim()
  if (key !== "") conditions.push(`key = ${literal(key)}`)
  if (WHOLE_NUMBER.test(filters.band.trim())) conditions.push(`band = ${Number(filters.band)}`)
  if (WHOLE_NUMBER.test(filters.fromOffset.trim())) conditions.push(`log_offset >= ${Number(filters.fromOffset)}`)
  if (LOCAL_DATETIME.test(filters.since)) conditions.push(`published_at >= ${literal(`${filters.since.replace("T", " ")}:00+00`)}::timestamptz`)
  return conditions
}

function whereClause(filters: EventFilters): string {
  const conditions = eventConditions(filters)
  return conditions.length === 0 ? "" : ` WHERE ${conditions.join(" AND ")}`
}

export interface EventQuery {
  topic: Pick<TopicSummary, "schema" | "table">
  filters: EventFilters
  page: number
}

export function eventsSql({ topic, filters, page }: EventQuery): string {
  return `SELECT band, log_offset, key, value, headers, published_at FROM ${queueTable(topic.schema, topic.table)}${whereClause(filters)} ORDER BY published_at DESC, seq DESC LIMIT ${EVENTS_PAGE_SIZE} OFFSET ${page * EVENTS_PAGE_SIZE}`
}

export function eventCountSql({ topic, filters }: Pick<EventQuery, "topic" | "filters">): string {
  return `SELECT count(*) AS total FROM ${queueTable(topic.schema, topic.table)}${whereClause(filters)}`
}

export interface TopicEvent {
  band: number
  /** Null until the stamper has numbered the event. */
  offset: number | null
  key: string | null
  value: unknown
  headers: unknown
  publishedAt: string
}

/** A jsonb column as the proxy hands it back: decoded, or as text. */
export function jsonColumn(value: unknown): unknown {
  if (typeof value !== "string") return value
  try {
    const parsed: unknown = JSON.parse(value)
    return parsed
  } catch {
    return value
  }
}

export function mapEvent(row: Record<string, unknown>): TopicEvent {
  return {
    band: num(row["band"]) ?? 0,
    offset: num(row["log_offset"]),
    key: row["key"] === null || row["key"] === undefined ? null : str(row["key"]),
    value: jsonColumn(row["value"]),
    headers: jsonColumn(row["headers"]),
    publishedAt: str(row["published_at"]),
  }
}

// --- Partitions ---

export interface TopicPartition {
  name: string
  from: Date | null
  to: Date | null
  /** When retention drops it: the end of its range plus the topic's retention. */
  dropsAt: Date | null
}

export function partitionsSql(topic: Pick<TopicSummary, "schema" | "table">): string {
  return `SELECT c.relname AS partition, pg_get_expr(c.relpartbound, c.oid) AS bound,
  (SELECT extract(epoch FROM t.retention_interval) FROM topic.topic_config t
   WHERE t.schema_name = ${literal(topic.schema)} AND t.topic = ${literal(topic.table)}) AS retention_seconds
FROM pg_inherits i
JOIN pg_class c ON c.oid = i.inhrelid
WHERE i.inhparent = to_regclass(${literal(queueTable(topic.schema, topic.table))}) AND NOT i.inhdetachpending
ORDER BY c.relname`
}

const BOUND = /FROM \('([^']+)'\) TO \('([^']+)'\)/

/** A partition bound's timestamp (`2026-12-20 00:00:00+00`) as a date. */
export function parseBound(text: string): Date | null {
  const iso = text.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00")
  const at = new Date(iso)
  return Number.isNaN(at.getTime()) ? null : at
}

export function mapPartition(row: Record<string, unknown>): TopicPartition {
  const bounds = BOUND.exec(str(row["bound"]))
  const from = bounds?.[1] === undefined ? null : parseBound(bounds[1])
  const to = bounds?.[2] === undefined ? null : parseBound(bounds[2])
  const retention = num(row["retention_seconds"])
  const dropsAt = to === null || retention === null ? null : new Date(to.getTime() + retention * 1000)
  return { name: str(row["partition"]), from, to, dropsAt }
}

// --- Groups ---

export const OFFSETS_SQL = `SELECT o.schema_name, o.topic, o.group_name, o.band, o.committed_offset,
  p.next_offset, p.next_offset - o.committed_offset AS lag
FROM topic.topic_offsets o
JOIN topic.topic_band_position p
  ON p.schema_name = o.schema_name AND p.topic = o.topic AND p.band = o.band
WHERE o.group_name NOT LIKE ${literal(SYNC_GROUP_LIKE)}
ORDER BY o.schema_name, o.topic, o.group_name, o.band`

export const MEMBERS_SQL = `SELECT g.group_name, g.state, count(m.member_id) AS members
FROM topic.topic_groups g
LEFT JOIN topic.topic_group_members m ON m.group_name = g.group_name
WHERE g.group_name NOT LIKE ${literal(SYNC_GROUP_LIKE)}
GROUP BY g.group_name, g.state
ORDER BY g.group_name`

export const LEASES_SQL = `SELECT topic, group_name, holder, extract(epoch FROM expires_at - now()) AS expires_in_seconds
FROM ${queueTable(TOPICS_SCHEMA, "leases")}
WHERE expires_at > now()
ORDER BY topic, group_name`

export interface BandPosition {
  band: number
  /** The next offset the group reads; -1 before it has committed. */
  position: number
  lag: number
}

export interface GroupRow {
  /** The queue table's name. */
  table: string
  group: string
  bands: BandPosition[]
  lag: number
  /** The SDK reader holding the group's lease, when one does. */
  holder: string | null
  leaseExpiresInSeconds: number | null
  /** Kafka members in the group. */
  members: number
  state: string | null
}

interface OffsetRow {
  table: string
  group: string
  band: BandPosition
}

export function mapOffset(row: Record<string, unknown>): OffsetRow {
  return {
    table: str(row["topic"]),
    group: str(row["group_name"]),
    band: { band: num(row["band"]) ?? 0, position: num(row["committed_offset"]) ?? -1, lag: num(row["lag"]) ?? 0 },
  }
}

export interface Lease {
  topic: string
  group: string
  holder: string
  expiresInSeconds: number
}

export function mapLease(row: Record<string, unknown>): Lease {
  return {
    topic: str(row["topic"]),
    group: str(row["group_name"]),
    holder: str(row["holder"]),
    expiresInSeconds: num(row["expires_in_seconds"]) ?? 0,
  }
}

export interface Membership {
  group: string
  state: string
  members: number
}

export function mapMembership(row: Record<string, unknown>): Membership {
  return { group: str(row["group_name"]), state: str(row["state"]), members: num(row["members"]) ?? 0 }
}

/**
 * Every group Studio can see, one row per topic and group: positions from the offsets, the reader from
 * the lease table, members from the Kafka group tables. A group that holds a lease but has committed
 * nothing is listed too, with no positions.
 */
export function buildGroups(
  offsets: readonly Record<string, unknown>[],
  leases: readonly Lease[],
  memberships: readonly Membership[],
): GroupRow[] {
  const rows = new Map<string, GroupRow>()
  const rowFor = (table: string, group: string): GroupRow => {
    const id = `${topicKey(table)}\u0000${group}`
    const found = rows.get(id)
    if (found !== undefined) return found
    const made: GroupRow = { table, group, bands: [], lag: 0, holder: null, leaseExpiresInSeconds: null, members: 0, state: null }
    rows.set(id, made)
    return made
  }
  for (const offset of offsets.map(mapOffset)) {
    const row = rowFor(offset.table, offset.group)
    row.bands.push(offset.band)
    row.lag += offset.band.lag
  }
  for (const lease of leases) {
    const row = rowFor(lease.topic, lease.group)
    row.holder = lease.holder
    row.leaseExpiresInSeconds = lease.expiresInSeconds
  }
  for (const row of rows.values()) {
    const member = memberships.find((m) => m.group === row.group)
    row.members = member?.members ?? 0
    row.state = member?.state ?? null
  }
  return [...rows.values()].sort((a, b) => a.table.localeCompare(b.table) || a.group.localeCompare(b.group))
}

// --- Words ---

/** `90` as `1m 30s`, `93784` as `1d 2h`: two units at most. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const units: Array<[string, number]> = [["d", 86_400], ["h", 3_600], ["m", 60], ["s", 1]]
  const parts: string[] = []
  let rest = total
  for (const [name, size] of units) {
    const count = Math.floor(rest / size)
    if (count > 0 || (name === "s" && parts.length === 0)) parts.push(`${count}${name}`)
    rest -= count * size
    if (parts.length === 2) break
  }
  return parts.join(" ")
}

export function formatRate(perMinute: number): string {
  if (perMinute === 0) return "0/min"
  return perMinute < 10 ? `${perMinute.toFixed(1)}/min` : `${Math.round(perMinute)}/min`
}

/** The date a partition drops, as `20 Dec 2026`, in UTC so it reads the same for everyone. */
export function formatDropDate(at: Date): string {
  return at.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}

/** What a failed read means: pg_topics is not installed in this database. */
export const EXTENSION_MISSING_TABLE = "topic.topic_config"
