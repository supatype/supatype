/**
 * Queues, as Studio reads them: `queues.config`, which a push writes for every `Queue<...>`
 * declaration, the queue tables beside it, and the share group state pg_topics keeps for them.
 *
 * A queue `<q>` is the pg_topics topic `queues.<q>_q` read by the share group `queues.<q>`. A
 * message is finished when its offset is below the group's window, or inside it with no
 * `topic.share_records` row. A queue nothing has been received from has no positions, so every
 * message in it waits.
 *
 * Every query here is a SELECT sent through the project's SQL proxy, with each name quoted and each
 * value written as a literal. The counts and the dead letter actions are the `queues` functions,
 * which only the service role may call (`queues-api.ts`).
 */

import { flag, jsonColumn, literal, num, str, textOrNull } from "./db-rows.js"
import { isJsonObject } from "./json.js"
import { qualifiedName } from "./sql-identifier.js"

/** The schema every queue object lives in, and the one PostgREST serves. */
export const QUEUES_SCHEMA = "queues"

export const QUEUES_PAGE_SIZE = 25

/** The table whose absence means the database has no queues. */
export const QUEUE_CONFIG_TABLE = "queues.config"

/** The job name a queue's handler runs are recorded under. */
export function queueJobName(queue: string): string {
  return `queue:${queue}`
}

// --- Declared queues ---

export interface QueueHandler {
  function: string
  batch: number
  timeout: number
}

export interface QueueConfig {
  queue: string
  partitions: number
  attempts: number
  visibilitySeconds: number
  retentionSeconds: number
  handler: QueueHandler | null
  /** False when this role may not read the queue's tables, or row level security hides its group. */
  readable: boolean
}

/**
 * No rows without pg_topics, whose tables every other read here needs.
 *
 * A queue is `readable` when the role may SELECT its table and pg_topics' share tables, and row
 * level security does not hide its group: the role is a member of the table's owner, or one that row
 * level security skips. Cloud's SQL editor is the second and not the first.
 */
export const CONFIG_SQL = `SELECT c.queue, c.partitions, c.attempts, c.handler,
  extract(epoch FROM c.visibility) AS visibility_seconds,
  extract(epoch FROM c.retention) AS retention_seconds,
  coalesce(has_table_privilege(k.oid, 'SELECT')
    AND (SELECT bool_and(has_table_privilege(to_regclass(t), 'SELECT'))
      FROM unnest(ARRAY['topic.share_positions', 'topic.share_records', 'topic.share_dead', 'topic.scheduled']) t)
    AND (pg_has_role(current_user, k.relowner, 'USAGE')
      OR (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user)), false) AS readable
FROM queues.config c
LEFT JOIN pg_class k ON k.oid = to_regclass(format('%I.%I', 'queues', c.queue || '_q'))
WHERE to_regclass('topic.share_records') IS NOT NULL
ORDER BY c.queue`

/**
 * Whether a queue has ever been pushed. `queues.config` is created by the first push that declares a
 * `Queue<...>`, so a project with none has no such table and `CONFIG_SQL` would fail. `to_regclass`
 * returns NULL instead of raising when the name resolves to nothing, so this is safe to run first on
 * any project and the queue read is skipped when there is nothing to read.
 */
export const QUEUES_PRESENT_SQL = `SELECT to_regclass('queues.config') IS NOT NULL AS present`

export function mapHandler(value: unknown): QueueHandler | null {
  const handler = jsonColumn(value)
  if (!isJsonObject(handler) || typeof handler["function"] !== "string") return null
  return { function: handler["function"], batch: num(handler["batch"]) ?? 10, timeout: num(handler["timeout"]) ?? 30_000 }
}

export function mapConfig(row: Record<string, unknown>): QueueConfig {
  return {
    queue: str(row["queue"]),
    partitions: num(row["partitions"]) ?? 0,
    attempts: num(row["attempts"]) ?? 0,
    visibilitySeconds: num(row["visibility_seconds"]) ?? 0,
    retentionSeconds: num(row["retention_seconds"]) ?? 0,
    handler: mapHandler(row["handler"]),
    readable: flag(row["readable"]),
  }
}

// --- Naming a queue in SQL ---

interface QueueSql {
  table: string
  topic: string
  /** The WHERE conditions that pick this queue's share group rows, the columns under `alias`. */
  group: (alias: string) => string
}

/** The group is the queue table owner's: another role may have one of the same name. */
function queueSql(queue: string): QueueSql {
  const table = qualifiedName(QUEUES_SCHEMA, `${queue}_q`)
  const topic = literal(`${queue}_q`)
  const owner = `(SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = to_regclass(${literal(table)}))`
  const group = (alias: string): string =>
    `${alias}.schema_name = 'queues' AND ${alias}.topic = ${topic} AND ${alias}.group_name = ${literal(`queues.${queue}`)} AND ${alias}.owner_role = ${owner}`
  return { table, topic, group }
}

// --- Live messages ---

export type MessageState = "waiting" | "received" | "delayed"

export interface QueueMessage {
  /** Null until the message has a position: still delayed, or not yet stamped. */
  id: string | null
  state: MessageState
  attempt: number
  returnsAt: string | null
  /** Null for a delayed message, which is not in the queue yet. */
  sentAt: string | null
  message: unknown
}

function delayedSql(q: QueueSql, limit: number): string {
  return `SELECT 0 AS part, s.not_before AS due, s.id AS seq, NULL::text AS id, 'delayed' AS state, 0 AS attempt,
    s.not_before AS returns_at, NULL::timestamptz AS sent_at, s.value AS message
  FROM topic.scheduled s
  WHERE s.schema_name = 'queues' AND s.topic = ${q.topic}
  ORDER BY s.not_before, s.id DESC LIMIT ${limit}`
}

const LEASED = "r.state = 'acquired' AND r.lock_until > now()"

/** Newest first. The offset floor keeps the read off the finished messages below every window. */
function liveSql(q: QueueSql, limit: number): string {
  return `SELECT 1, NULL::timestamptz, q.seq, q.band::text || ':' || q.log_offset::text,
    CASE WHEN ${LEASED} THEN 'received' ELSE 'waiting' END,
    coalesce(r.delivery_count, 0),
    CASE WHEN ${LEASED} THEN r.lock_until
         WHEN r.state = 'available' AND r.available_at > now() THEN r.available_at END,
    q.published_at, q.value
  FROM ${q.table} q
  LEFT JOIN topic.share_positions p ON ${q.group("p")} AND p.band = q.band
  LEFT JOIN topic.share_records r ON ${q.group("r")} AND r.band = q.band AND r.log_offset = q.log_offset
  WHERE (q.log_offset IS NULL OR q.log_offset >= coalesce((SELECT min(start_offset) FROM topic.share_positions m WHERE ${q.group("m")}), 0))
    AND (p.band IS NULL OR q.log_offset IS NULL OR q.log_offset >= p.end_offset OR r.log_offset IS NOT NULL)
  ORDER BY q.published_at DESC, q.seq DESC LIMIT ${limit}`
}

/** One page: the delayed messages, then the ones in the queue. Each side reads at most to the page's end. */
export function messagesSql(queue: string, page: number): string {
  const q = queueSql(queue)
  const through = (page + 1) * QUEUES_PAGE_SIZE
  return `SELECT id, state, attempt, returns_at, sent_at, message FROM (
  (${delayedSql(q, through)})
  UNION ALL
  (${liveSql(q, through)})
) m ORDER BY part, due, sent_at DESC, seq DESC LIMIT ${QUEUES_PAGE_SIZE} OFFSET ${page * QUEUES_PAGE_SIZE}`
}

function messageState(value: unknown): MessageState {
  return value === "received" || value === "delayed" ? value : "waiting"
}

export function mapMessage(row: Record<string, unknown>): QueueMessage {
  return {
    id: textOrNull(row["id"]),
    state: messageState(row["state"]),
    attempt: num(row["attempt"]) ?? 0,
    returnsAt: textOrNull(row["returns_at"]),
    sentAt: textOrNull(row["sent_at"]),
    message: jsonColumn(row["message"]),
  }
}

// --- Dead letters ---

export interface DeadLetter {
  id: string
  reason: string
  attempts: number
  diedAt: string
  /** Its row had already left the queue, so there is no message to send again. */
  gone: boolean
  message: unknown
}

/** How many dead letters there are, and the newest one's time: what "all" means when it is confirmed. */
export interface DeadCount {
  total: number
  newest: string
}

const DEAD_ID = "d.band::text || ':' || d.log_offset::text"

export function deadSql(queue: string, page: number): string {
  return `SELECT ${DEAD_ID} AS id, d.reason, d.delivery_count AS attempts, d.archived_at AS died_at,
  d.published_at IS NULL AS gone, d.value AS message
FROM topic.share_dead d WHERE ${queueSql(queue).group("d")}
ORDER BY d.archived_at DESC, d.band, d.log_offset LIMIT ${QUEUES_PAGE_SIZE} OFFSET ${page * QUEUES_PAGE_SIZE}`
}

export function deadCountSql(queue: string): string {
  return `SELECT count(*) AS total, max(archived_at)::text AS newest FROM topic.share_dead d WHERE ${queueSql(queue).group("d")}`
}

/** The ids of the dead letters up to `newest`, so one that arrives after the question is left alone. */
export function deadIdsSql(queue: string, newest: string, offset: number): string {
  return `SELECT ${DEAD_ID} AS id, d.published_at IS NULL AS gone
FROM topic.share_dead d WHERE ${queueSql(queue).group("d")} AND d.archived_at <= ${literal(newest)}
ORDER BY d.archived_at, d.band, d.log_offset LIMIT ${DEAD_IDS_CHUNK} OFFSET ${offset}`
}

export const DEAD_IDS_CHUNK = 1000

export function mapDead(row: Record<string, unknown>): DeadLetter {
  return {
    id: str(row["id"]),
    reason: str(row["reason"]),
    attempts: num(row["attempts"]) ?? 0,
    diedAt: str(row["died_at"]),
    gone: flag(row["gone"]),
    message: jsonColumn(row["message"]),
  }
}

export function mapDeadCount(row: Record<string, unknown> | undefined): DeadCount {
  return { total: num(row?.["total"]) ?? 0, newest: str(row?.["newest"]) }
}

// --- Intervals ---

const UNIT_SECONDS: Record<string, number> = { year: 31_557_600, mon: 2_592_000, day: 86_400 }
const CLOCK = /(-)?(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/

/** A Postgres interval as PostgREST writes it (`1 day 02:03:04.5`), in seconds. */
export function intervalSeconds(value: unknown): number | null {
  if (typeof value !== "string") return null
  const clock = CLOCK.exec(value)
  let seconds = 0
  if (clock !== null) {
    const [, sign, hours, minutes, rest] = clock
    seconds = (Number(hours) * 3600 + Number(minutes) * 60 + Number(rest)) * (sign === "-" ? -1 : 1)
  }
  const parts = [...value.matchAll(/(-?\d+) (year|mon|day)s?/g)]
  for (const [, count, unit = ""] of parts) seconds += Number(count) * (UNIT_SECONDS[unit] ?? 0)
  return clock === null && parts.length === 0 ? null : seconds
}
