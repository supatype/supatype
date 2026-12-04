import { afterAll, beforeAll, describe, expect, it } from "vitest"
import pg from "pg"
import { ReplicationListener, SLOT_PAGE_ROWS, type SkippedChanges } from "../src/replication.js"
import type { WalChange } from "../src/types.js"

/**
 * One transaction that changes a great many rows, read from a real slot.
 *
 * On 3 Dec 2026 a single `UPDATE` of 103,000 rows on a table with `REPLICA IDENTITY FULL` took a
 * project's database down. The slot was read in wal2json format 1, which builds a transaction as
 * one JSON document in the backend's memory, and the role reading it had a 100 MB
 * `temp_file_limit`. The read failed at that limit, was retried every 8 seconds at the same
 * position for six hours, and the backend grew on each attempt until Postgres was killed for
 * memory, 35 times.
 *
 * Two things are asserted against a real database, because both are facts about Postgres and
 * wal2json and not about this code: a large transaction arrives as rows that can be delivered a
 * page at a time, and a transaction the reading role cannot be handed is moved past, so what
 * commits after it is still delivered.
 *
 * Needs `DATABASE_URL` for a superuser on a database with `wal2json` and `wal_level=logical`: the
 * second case gives a role a `temp_file_limit`, which only a superuser may set. Skips otherwise.
 */
const databaseUrl = process.env["DATABASE_URL"]

const ROLE = "rt_limited_reader"
const ROLE_PASSWORD = "rt-limited-reader-password"
const TABLE = "rt_large_transaction"
const READABLE_SLOT = "rt_large_readable_slot"
const UNREADABLE_SLOT = "rt_large_unreadable_slot"
const ROWS = 20_000

/** The same connection, as the role whose temporary files are limited. */
function asLimitedRole(url: string): string {
  const parsed = new URL(url)
  parsed.username = ROLE
  parsed.password = ROLE_PASSWORD
  return parsed.toString()
}

async function until(what: string, met: () => boolean | Promise<boolean>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await met())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

describe.skipIf(!databaseUrl)("one large transaction against a real slot", () => {
  let admin: pg.Client

  /** Every row of the table written in a single transaction, each about 200 bytes wide. */
  const writeLargeTransaction = async (firstId: number): Promise<void> => {
    await admin.query(
      `INSERT INTO public.${TABLE} SELECT g, repeat('x', 200) FROM generate_series($1::int, $1::int + $2::int - 1) g`,
      [firstId, ROWS],
    )
  }

  const dropSlot = (slot: string): Promise<unknown> =>
    admin.query(`SELECT pg_drop_replication_slot($1)`, [slot]).catch(() => undefined /* not there */)

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: databaseUrl })
    await admin.connect()
    // The limits Supatype Cloud gives every service role, with the temporary file limit scaled down
    // so 20,000 rows exceed it the way 103,000 exceeded 100 MB.
    await admin.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${ROLE}') THEN
          CREATE ROLE ${ROLE} LOGIN REPLICATION PASSWORD '${ROLE_PASSWORD}';
        END IF;
      END $$;
    `)
    await admin.query(`ALTER ROLE ${ROLE} SET work_mem = '1MB'`)
    await admin.query(`ALTER ROLE ${ROLE} SET temp_file_limit = '2MB'`)
    await admin.query(`ALTER ROLE ${ROLE} SET statement_timeout = '30s'`)
    await admin.query(`DROP TABLE IF EXISTS public.${TABLE}`)
    await admin.query(`CREATE TABLE public.${TABLE} (id int PRIMARY KEY, pad text)`)
    await admin.query(`ALTER TABLE public.${TABLE} REPLICA IDENTITY FULL`)
    await dropSlot(READABLE_SLOT)
    await dropSlot(UNREADABLE_SLOT)
  })

  afterAll(async () => {
    await dropSlot(READABLE_SLOT)
    await dropSlot(UNREADABLE_SLOT)
    await admin.query(`DROP TABLE IF EXISTS public.${TABLE}`)
    await admin.query(`DROP ROLE IF EXISTS ${ROLE}`)
    await admin.end()
  })

  it("delivers every row, with no more than a page of deliveries in flight", async () => {
    const changes: WalChange[] = []
    let inFlight = 0
    let mostInFlight = 0
    const listener = new ReplicationListener({ databaseUrl: databaseUrl!, slotName: READABLE_SLOT, pollInterval: 100 })
    listener.onChange(async (change) => {
      // The slot carries the whole database, and other test files write to it while this one runs.
      if (change.table !== TABLE) return
      inFlight++
      mostInFlight = Math.max(mostInFlight, inFlight)
      await new Promise((resolve) => setImmediate(resolve))
      changes.push(change)
      inFlight--
    })
    await listener.start()

    try {
      await writeLargeTransaction(1)
      await until("the whole transaction", () => changes.length >= ROWS, 60_000)

      expect(changes.length).toBe(ROWS)
      expect(new Set(changes.map((c) => c.newRecord?.["id"])).size, "every row once").toBe(ROWS)
      expect(mostInFlight, "deliveries are waited for a page at a time").toBeLessThanOrEqual(SLOT_PAGE_ROWS)
      // One transaction, so one commit position, on its first change and its last alike.
      expect(changes[0]?.commitLsn).toBeDefined()
      expect(new Set(changes.map((c) => c.commitLsn)).size).toBe(1)
    } finally {
      await listener.stop()
    }
  }, 90_000)

  it("moves past a transaction its role cannot be handed, and delivers what commits after", async () => {
    const changes: WalChange[] = []
    const skipped: SkippedChanges[] = []
    const listener = new ReplicationListener({
      databaseUrl: asLimitedRole(databaseUrl!),
      slotName: UNREADABLE_SLOT,
      pollInterval: 100,
    })
    listener.onChange((change) => {
      if (change.table === TABLE) changes.push(change)
    })
    listener.onChangesSkipped((range) => void skipped.push(range))
    await listener.start()

    try {
      await writeLargeTransaction(ROWS + 1)
      const written = (await admin.query<{ lsn: string }>(`SELECT pg_current_wal_flush_lsn()::text AS lsn`)).rows[0]?.lsn

      // The slot used to stay where it was for as long as the service ran.
      await until(
        "the slot to move past the transaction",
        async () =>
          (
            await admin.query<{ past: boolean }>(
              `SELECT confirmed_flush_lsn >= $2::pg_lsn AS past FROM pg_replication_slots WHERE slot_name = $1`,
              [UNREADABLE_SLOT, written],
            )
          ).rows[0]?.past === true,
        60_000,
      )

      await admin.query(`INSERT INTO public.${TABLE} VALUES (-1, 'after')`)
      await until("the change committed afterwards", () => changes.some((c) => c.newRecord?.["id"] === -1), 20_000)

      expect(changes.map((c) => c.newRecord?.["id"]), "nothing of the unreadable transaction").toEqual([-1])
      expect(skipped.length).toBe(1)
      expect(skipped[0]?.from).not.toBe(skipped[0]?.to)
    } finally {
      await listener.stop()
    }
  }, 120_000)
})
