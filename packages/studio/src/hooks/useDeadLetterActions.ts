import { useState } from "react"
import type { SupatypeClient } from "@supatype/client"
import { flag, str } from "../lib/db-rows.js"
import { DEAD_IDS_CHUNK, deadIdsSql, type DeadCount } from "../lib/queues.js"
import { deleteDead, requeueDead } from "../lib/queues-api.js"
import { useAdminClient } from "./useAdminClient.js"
import { useProjectProxy, type ProjectProxy } from "./useProjectProxy.js"

export interface DeadLetterActions {
  busy: boolean
  /** What the last action did, in words. */
  done: string | null
  error: string | null
  requeue: (id: string) => void
  remove: (id: string) => void
  requeueAll: (counted: DeadCount) => void
  removeAll: (counted: DeadCount) => void
}

interface Target {
  sql: ProjectProxy["sql"]
  client: SupatypeClient
  queue: string
}

interface DeadId {
  id: string
  gone: boolean
}

export function deadLetters(count: number): string {
  return `${count.toLocaleString("en-GB")} dead ${count === 1 ? "letter" : "letters"}`
}

/** Every id up to the newest one counted, read in chunks before anything is changed. */
async function countedIds({ sql, queue }: Target, { newest }: DeadCount): Promise<DeadId[]> {
  const ids: DeadId[] = []
  for (;;) {
    const { rows } = await sql(deadIdsSql(queue, newest, ids.length))
    ids.push(...rows.map((row) => ({ id: str(row["id"]), gone: flag(row["gone"]) })))
    if (rows.length < DEAD_IDS_CHUNK) return ids
  }
}

async function removeCounted(target: Target, counted: DeadCount): Promise<string> {
  const ids = (await countedIds(target, counted)).map((row) => row.id)
  let deleted = 0
  for (let at = 0; at < ids.length; at += DEAD_IDS_CHUNK) {
    deleted += await deleteDead(target.client, target.queue, ids.slice(at, at + DEAD_IDS_CHUNK))
  }
  return `${deadLetters(deleted)} deleted.`
}

/** One at a time, since `queues.requeue` takes one. A message whose row is gone stays where it is. */
async function requeueCounted(target: Target, counted: DeadCount): Promise<string> {
  const ids = await countedIds(target, counted)
  const sendable = ids.filter((row) => !row.gone)
  for (const { id } of sendable) await requeueDead(target.client, target.queue, id)
  const left = ids.length - sendable.length
  const kept = left === 0 ? "" : ` ${deadLetters(left)} had no message left to send and stayed.`
  return `${deadLetters(sendable.length)} requeued.${kept}`
}

/** The writes of the Dead letters page; `changed` rereads the list, after a failure too. */
export function useDeadLetterActions(queue: string, changed: () => void): DeadLetterActions {
  const client = useAdminClient()
  const { sql } = useProjectProxy()
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const target: Target = { sql, client, queue }

  const run = (act: () => Promise<string>): void => {
    setBusy(true)
    setDone(null)
    setError(null)
    act()
      .then(setDone)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "The action failed"))
      .finally(() => {
        setBusy(false)
        changed()
      })
  }

  return {
    busy,
    done,
    error,
    requeue: (id) => run(async () => { await requeueDead(client, queue, id); return `${id} requeued.` }),
    remove: (id) => run(async () => `${deadLetters(await deleteDead(client, queue, [id]))} deleted.`),
    requeueAll: (counted) => run(() => requeueCounted(target, counted)),
    removeAll: (counted) => run(() => removeCounted(target, counted)),
  }
}
