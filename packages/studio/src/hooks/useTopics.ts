import { useCallback, useState } from "react"
import { useApiQuery, type ApiQueryResult } from "./useApiQuery.js"
import { usePlatform } from "./usePlatform.js"
import { useProjectProxy, type ProjectProxy } from "./useProjectProxy.js"
import { useStudioCapability } from "./useStudioCapability.js"
import { isMissingTable, type DatabaseFailure } from "../lib/database-error.js"
import {
  EXTENSION_MISSING_TABLE,
  HEALTH_SQL,
  LEASES_SQL,
  MEMBERS_SQL,
  OFFSETS_SQL,
  OVERVIEW_SQL,
  activitySql,
  buildGroups,
  eventCountSql,
  eventsSql,
  mapActivity,
  mapEvent,
  mapHealth,
  mapLease,
  mapMembership,
  mapPartition,
  mapRetry,
  mapSummary,
  mapSyncError,
  partitionsSql,
  retryErrorsSql,
  syncErrorCountSql,
  syncErrorsSql,
  topicName,
  type EventQuery,
  type GroupRow,
  type RetryOutcome,
  type SyncError,
  type TopicActivity,
  type TopicEvent,
  type TopicHealth,
  type TopicPartition,
  type TopicSummary,
} from "../lib/topics.js"

/** Whether a failed read says pg_topics is not installed here, which is an empty project and not an error. */
export function extensionMissing(failure: DatabaseFailure | null): boolean {
  return failure !== null && isMissingTable(failure, EXTENSION_MISSING_TABLE)
}

type Sql = ProjectProxy["sql"]

/** Mapped rows of `query`, or none when the read fails: for the parts of a page that may be absent. */
async function rowsOr<R>(sql: Sql, query: string, map: (row: Record<string, unknown>) => R): Promise<R[]> {
  try {
    return (await sql(query)).rows.map(map)
  } catch {
    return []
  }
}

// --- Overview ---

export interface TopicRow extends TopicSummary {
  /** Null when the queue table could not be read. */
  activity: TopicActivity | null
  /** Null when `topic.health()` could not be read. */
  health: TopicHealth | null
}

export interface TopicOverview {
  topics: TopicRow[]
  /** Set when health could not be read, so the page says so instead of showing no health. */
  healthUnavailable: boolean
}

async function readHealth(sql: Sql): Promise<TopicHealth[] | null> {
  try {
    return (await sql(HEALTH_SQL)).rows.map(mapHealth)
  } catch {
    return null
  }
}

async function readActivity(sql: Sql, summary: TopicSummary): Promise<TopicActivity | null> {
  try {
    return mapActivity((await sql(activitySql(summary))).rows[0])
  } catch {
    return null
  }
}

async function readSummaries(sql: Sql): Promise<TopicSummary[]> {
  return (await sql(OVERVIEW_SQL)).rows.map(mapSummary)
}

export async function readOverview(sql: Sql): Promise<TopicOverview> {
  const summaries = await readSummaries(sql)
  const [health, activities] = await Promise.all([readHealth(sql), Promise.all(summaries.map((s) => readActivity(sql, s)))])
  const topics = summaries.map((summary, i) => ({
    ...summary,
    activity: activities[i] ?? null,
    health: health?.find((h) => h.schema === summary.schema && h.table === summary.table) ?? null,
  }))
  return { topics, healthUnavailable: health === null && summaries.length > 0 }
}

/**
 * Whether Studio has been told this caller may run SQL. Topics are read through the SQL route, so a
 * panel that sits on another screen (the schema view, the Dashboard) reads nothing until the server
 * has said so: a role it refuses would otherwise be sent a query on every visit.
 */
export function useTopicsReadable(): boolean {
  return useStudioCapability().permissions["sqlEditor"] === true
}

export function useTopicOverview(): ApiQueryResult<TopicOverview> {
  const proxy = useProjectProxy()
  return useApiQuery(() => readOverview(proxy.sql), [proxy])
}

/** The overview for a panel on another screen: nothing is read until `enabled`. */
export function useTopicOverviewWhen(enabled: boolean): ApiQueryResult<TopicOverview | null> {
  const proxy = useProjectProxy()
  return useApiQuery(async () => (enabled ? readOverview(proxy.sql) : null), [proxy, enabled])
}

/** The declared topics alone, without the activity and health reads the overview adds. */
export function useTopicList(): ApiQueryResult<TopicSummary[]> {
  const proxy = useProjectProxy()
  return useApiQuery(() => readSummaries(proxy.sql), [proxy])
}

// --- Health, for the dashboard ---

/** The health rows, or null when they cannot be read (pg_topics absent, or a role without access). */
export function useTopicHealth(enabled: boolean): ApiQueryResult<TopicHealth[] | null> {
  const proxy = useProjectProxy()
  return useApiQuery(async () => (enabled ? readHealth(proxy.sql) : null), [proxy, enabled])
}

// --- Events ---

export interface TopicEvents {
  events: TopicEvent[]
  total: number
  partitions: TopicPartition[]
}

export async function readEvents(sql: Sql, query: EventQuery): Promise<TopicEvents> {
  const [events, count, partitions] = await Promise.all([
    sql(eventsSql(query)),
    sql(eventCountSql(query)),
    rowsOr(sql, partitionsSql(query.topic), mapPartition),
  ])
  return { events: events.rows.map(mapEvent), total: Number(count.rows[0]?.["total"] ?? 0), partitions }
}

/** One topic's events; null until a topic is chosen. */
export function useTopicEvents(query: EventQuery | null): ApiQueryResult<TopicEvents | null> {
  const proxy = useProjectProxy()
  // The query is rebuilt every render; its serialised form is its identity.
  return useApiQuery(async () => (query === null ? null : readEvents(proxy.sql, query)), [proxy, JSON.stringify(query)])
}

// --- Sync errors ---

export interface SyncErrors {
  errors: SyncError[]
  total: number
}

export async function readSyncErrors(sql: Sql, topic: TopicSummary, page: number): Promise<SyncErrors> {
  const [list, count] = await Promise.all([sql(syncErrorsSql(topic, page)), sql(syncErrorCountSql(topic))])
  return { errors: list.rows.map(mapSyncError), total: Number(count.rows[0]?.["total"] ?? 0) }
}

/** One page of a synced topic's error table, newest failure first. */
export function useSyncErrors(topic: TopicSummary, page: number): ApiQueryResult<SyncErrors> {
  const proxy = useProjectProxy()
  return useApiQuery(() => readSyncErrors(proxy.sql, topic, page), [proxy, topic.schema, topic.table, page])
}

export interface Retry {
  /** Run `topic.retry_errors`; `onDone` runs after a call that went through. */
  run: (onDone: () => void) => Promise<void>
  busy: boolean
  outcome: RetryOutcome | null
  error: string | null
}

/**
 * Retries one topic's failed records. `retry_errors` checks the caller owns the base table. On Cloud
 * the SQL editor's login never does, so the retry goes to a route that runs it as the project's role;
 * self-host has no such route and runs it through the SQL proxy, which the Topics pages already need
 * (they are gated on the SQL editor). A refusal comes back as an error to show.
 */
export function useRetryErrors(topic: TopicSummary): Retry {
  const proxy = useProjectProxy()
  const { platformUrl, projectRef } = usePlatform()
  const onCloud = platformUrl !== undefined && projectRef !== undefined
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<RetryOutcome | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = useCallback(async (onDone: () => void): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await (onCloud ? proxy.studioTopicRetry(topicName(topic)) : proxy.sql(retryErrorsSql(topic)))
      setOutcome(mapRetry(result.rows[0]))
      onDone()
    } catch (err) {
      setError(err instanceof Error ? err.message : "The retry failed")
    } finally {
      setBusy(false)
    }
  }, [proxy, topic, onCloud])
  return { run, busy, outcome, error }
}

// --- Groups ---

export interface TopicGroups {
  groups: GroupRow[]
  /** Topics in the database: with none, the page shows how to declare one instead of "no groups". */
  topicCount: number
}

const TOPIC_COUNT_SQL = "SELECT count(*) AS total FROM topic.topic_config"

export async function readGroups(sql: Sql): Promise<TopicGroups> {
  const [offsets, leases, memberships, count] = await Promise.all([
    sql(OFFSETS_SQL),
    rowsOr(sql, LEASES_SQL, mapLease),
    rowsOr(sql, MEMBERS_SQL, mapMembership),
    sql(TOPIC_COUNT_SQL),
  ])
  return { groups: buildGroups(offsets.rows, leases, memberships), topicCount: Number(count.rows[0]?.["total"] ?? 0) }
}

export function useTopicGroups(): ApiQueryResult<TopicGroups> {
  const proxy = useProjectProxy()
  return useApiQuery(() => readGroups(proxy.sql), [proxy])
}
