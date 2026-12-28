/**
 * The replication slot itself: whether it is there, whether it can still be read, and replacing it
 * when it cannot.
 *
 * A slot Postgres has invalidated is never readable again. That happens when the WAL it needs is
 * removed (`max_slot_wal_keep_size`) and, on a server that was a standby in between, when rows it
 * needs are removed. A primary that fails over and later back finds its old slot in that state,
 * since slots are not copied between the copies of a database.
 */

import type pg from "pg"

/**
 * Drop the slot, only if Postgres reports it can no longer be read and nothing holds it.
 *
 * `wal_status = 'lost'` is that report on every supported version, 13 to 18: from 16 the server
 * sets it for an invalidation of any reason, and before that the only reason was removed WAL.
 * `invalidation_reason` exists only from 17, so it is read through `to_jsonb`, which answers null
 * for a column the server does not have. 16 has `conflicting`, which it sets for a slot lost to
 * removed WAL as well, so it names no reason.
 *
 * One statement, so the slot judged is the slot dropped. A healthy slot that is far behind is
 * `extended` or `unreserved`, never `lost`.
 */
const DROP_LOST_SLOT_QUERY =
  "SELECT COALESCE(to_jsonb(s) ->> 'invalidation_reason', 'wal_status lost') AS reason, " +
  "s.confirmed_flush_lsn::text AS position, pg_drop_replication_slot(s.slot_name) " +
  "FROM pg_replication_slots s WHERE s.slot_name = $1 AND s.slot_type = 'logical' " +
  "AND s.database = current_database() AND s.wal_status = 'lost' AND NOT s.active"

/** A slot that was lost: why, and how far it had confirmed. */
export interface LostSlot {
  reason: string
  position: string | null
}

/** The slot just dropped because it was invalidated, or null when there was none to drop. */
export async function dropLostSlot(client: pg.Client, slotName: string): Promise<LostSlot | null> {
  const result = await client.query<LostSlot>(DROP_LOST_SLOT_QUERY, [slotName])
  return result.rows[0] ?? null
}

export async function slotExists(client: pg.Client, slotName: string): Promise<boolean> {
  const result = await client.query(`SELECT 1 FROM pg_replication_slots WHERE slot_name = $1`, [slotName])
  return result.rows.length > 0
}

export async function createSlot(client: pg.Client, slotName: string): Promise<void> {
  await client.query(`SELECT pg_create_logical_replication_slot($1, 'wal2json')`, [slotName])
}
