/**
 * The `queues` functions only the service role may run: the counts, and requeue and delete of dead
 * letters. The SQL proxy carries no claims, so these go through the data API as the service role,
 * which Studio's proxy grants to admins and developers.
 */

import type { SupatypeClient } from "@supatype/client"
import { num, str } from "./db-rows.js"
import { isJsonObject } from "./json.js"
import { intervalSeconds, mapHandler, QUEUES_SCHEMA, type QueueHandler } from "./queues.js"

/** Through the client, which carries the session and the environment Studio is open on. */
async function queuesRpc(client: SupatypeClient, fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await client.rpc(fn, args, { schema: QUEUES_SCHEMA })
  if (error !== null) throw new Error(error.message)
  return data
}

/** One row of `queues.stats()`. */
export interface QueueStats {
  queue: string
  waiting: number
  received: number
  delayed: number
  dead: number
  oldestWaitingSeconds: number | null
  handler: QueueHandler | null
}

function mapStats(row: Record<string, unknown>): QueueStats {
  return {
    queue: str(row["queue"]),
    waiting: num(row["available"]) ?? 0,
    received: num(row["acquired"]) ?? 0,
    delayed: num(row["delayed"]) ?? 0,
    dead: num(row["dead"]) ?? 0,
    oldestWaitingSeconds: intervalSeconds(row["oldest_available_age"]),
    handler: mapHandler(row["handler"]),
  }
}

export async function fetchQueueStats(client: SupatypeClient): Promise<QueueStats[]> {
  const rows = await queuesRpc(client, "stats", {})
  if (!Array.isArray(rows)) throw new Error("queues.stats did not answer with rows")
  return rows.filter(isJsonObject).map(mapStats)
}

export async function requeueDead(client: SupatypeClient, queue: string, id: string): Promise<void> {
  await queuesRpc(client, "requeue", { queue, id })
}

/** How many were deleted. */
export async function deleteDead(client: SupatypeClient, queue: string, ids: readonly string[]): Promise<number> {
  return num(await queuesRpc(client, "delete_dead", { queue, ids })) ?? 0
}
