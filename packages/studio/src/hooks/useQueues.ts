import type { SupatypeClient } from "@supatype/client"
import { isMissingTable, type DatabaseFailure } from "../lib/database-error.js"
import { flag } from "../lib/db-rows.js"
import {
  CONFIG_SQL,
  QUEUE_CONFIG_TABLE,
  QUEUES_PRESENT_SQL,
  deadCountSql,
  deadSql,
  mapConfig,
  mapDead,
  mapDeadCount,
  mapMessage,
  messagesSql,
  queueJobName,
  type DeadCount,
  type DeadLetter,
  type QueueConfig,
  type QueueMessage,
} from "../lib/queues.js"
import { fetchQueueStats, type QueueStats } from "../lib/queues-api.js"
import { fetchRuns, type RunRecord } from "../lib/schedules-admin.js"
import { useAdminClient } from "./useAdminClient.js"
import { useApiQuery, type ApiQueryResult } from "./useApiQuery.js"
import { useProjectProxy, type ProjectProxy } from "./useProjectProxy.js"
import { useSqlReadable } from "./useSqlReadable.js"

type Sql = ProjectProxy["sql"]

/** Whether a failed read says the database has no queues, which is an empty project and not an error. */
export function queuesMissing(failure: DatabaseFailure | null): boolean {
  return failure !== null && isMissingTable(failure, QUEUE_CONFIG_TABLE)
}

async function readQueues(sql: Sql): Promise<QueueConfig[]> {
  // A project with no queue has no queues.config, and selecting from it would fail with a 422 on
  // every load. Ask whether the table exists first, which never errors, and read it only when it
  // does.
  if (!flag((await sql(QUEUES_PRESENT_SQL)).rows[0]?.["present"])) return []
  return (await sql(CONFIG_SQL)).rows.map(mapConfig)
}

export function useQueueList(): ApiQueryResult<QueueConfig[]> {
  const proxy = useProjectProxy()
  return useApiQuery(() => readQueues(proxy.sql), [proxy])
}

/**
 * The list for a panel on another screen: nothing is read until the server has said this role may
 * run SQL, so a role it refuses is not sent a query on every visit.
 */
export function useQueueListForPanel(): ApiQueryResult<QueueConfig[] | null> {
  const proxy = useProjectProxy()
  const enabled = useSqlReadable()
  return useApiQuery(async () => (enabled ? readQueues(proxy.sql) : null), [proxy, enabled])
}

/** Declared queues with their counts, or none when there is no queue to ask about. */
async function readStats(sql: Sql, client: SupatypeClient): Promise<QueueStats[]> {
  if ((await readQueues(sql)).length === 0) return []
  return fetchQueueStats(client)
}

/** For the Dashboard: null until this role may read, so the card stays hidden. */
export function useQueueStatsForPanel(): ApiQueryResult<QueueStats[] | null> {
  const proxy = useProjectProxy()
  const client = useAdminClient()
  const enabled = useSqlReadable()
  return useApiQuery(async () => (enabled ? readStats(proxy.sql, client) : null), [proxy, client, enabled])
}

export interface QueueRow extends QueueStats {
  /** The handler's latest run; null when it has none; undefined when the history could not be read. */
  lastRun: RunRecord | null | undefined
}

async function readLastRun(client: SupatypeClient, stats: QueueStats): Promise<QueueRow["lastRun"]> {
  if (stats.handler === null) return null
  try {
    return (await fetchRuns(client, queueJobName(stats.queue), 1))[0] ?? null
  } catch {
    return undefined
  }
}

export function useQueueOverview(): ApiQueryResult<QueueRow[]> {
  const proxy = useProjectProxy()
  const client = useAdminClient()
  return useApiQuery(async () => {
    const stats = await readStats(proxy.sql, client)
    return Promise.all(stats.map(async (row) => ({ ...row, lastRun: await readLastRun(client, row) })))
  }, [proxy, client])
}

export interface MessagePage {
  messages: QueueMessage[]
  total: number
}

/** The total is `queues.stats()`'s, which pg_topics works out from offsets without reading the queue. */
export function useQueueMessages(queue: string, page: number): ApiQueryResult<MessagePage> {
  const proxy = useProjectProxy()
  const client = useAdminClient()
  return useApiQuery(async () => {
    const [rows, stats] = await Promise.all([proxy.sql(messagesSql(queue, page)), fetchQueueStats(client)])
    const counts = stats.find((s) => s.queue === queue)
    const total = counts === undefined ? 0 : counts.waiting + counts.received + counts.delayed
    return { messages: rows.rows.map(mapMessage), total }
  }, [proxy, client, queue, page])
}

export interface DeadPage extends DeadCount {
  letters: DeadLetter[]
}

export function useDeadLetters(queue: string, page: number): ApiQueryResult<DeadPage> {
  const proxy = useProjectProxy()
  return useApiQuery(async () => {
    const [letters, count] = await Promise.all([proxy.sql(deadSql(queue, page)), proxy.sql(deadCountSql(queue))])
    return { letters: letters.rows.map(mapDead), ...mapDeadCount(count.rows[0]) }
  }, [proxy, queue, page])
}
