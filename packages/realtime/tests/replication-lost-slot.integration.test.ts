import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import pg from "pg"
import { ReplicationListener, type SkippedChanges } from "../src/replication.js"
import { SCHEMA_PUSH_LOCK_CLASSID, SCHEMA_PUSH_LOCK_OBJID } from "../src/schema-push-lock.js"
import type { WalChange } from "../src/types.js"
import { createSlot } from "../src/replication-slot.js"
import { until } from "./fixtures/until.js"

/**
 * A slot Postgres has really invalidated, by removing the WAL it needed.
 *
 * Needs `SLOT_LOSS_DATABASE_URL` for a superuser on a database with `wal2json` and
 * `wal_level=logical`, and nothing else using that server: `max_slot_wal_keep_size` is lowered for
 * the whole of it, which invalidates any slot that is behind. That is why this is not
 * `DATABASE_URL`, which the other integration tests share while they run beside each other.
 * Skips otherwise.
 */
const databaseUrl = process.env["SLOT_LOSS_DATABASE_URL"]

const TABLE = "rt_lost_slot"
const SLOT = "rt_lost_slot_test"

describe.skipIf(!databaseUrl)("a slot Postgres has invalidated", () => {
  let admin: pg.Client
  let listener: ReplicationListener | null = null

  const walStatus = async (): Promise<string | undefined> =>
    (
      await admin.query<{ wal_status: string }>(
        `SELECT wal_status FROM pg_replication_slots WHERE slot_name = $1`,
        [SLOT],
      )
    ).rows[0]?.wal_status

  const dropSlot = (): Promise<unknown> =>
    admin.query(`SELECT pg_drop_replication_slot($1)`, [SLOT]).catch(() => undefined /* not there */)

  const limitSlotWal = async (size: string | null): Promise<void> => {
    await admin.query(
      size === null
        ? "ALTER SYSTEM RESET max_slot_wal_keep_size"
        : `ALTER SYSTEM SET max_slot_wal_keep_size = '${size}'`,
    )
    await admin.query("SELECT pg_reload_conf()")
  }

  /** Move the WAL on past what the slot may keep, and have a checkpoint remove it. */
  const invalidateSlot = async (): Promise<void> => {
    await limitSlotWal("1MB")
    await until("the slot to be invalidated", async () => {
      await admin.query(`INSERT INTO public.${TABLE} (note) VALUES ('filler')`)
      await admin.query("SELECT pg_switch_wal()")
      await admin.query("CHECKPOINT")
      return (await walStatus()) === "lost"
    })
    await limitSlotWal(null)
  }

  const listen = async (): Promise<{ notes: unknown[]; skipped: SkippedChanges[] }> => {
    const notes: unknown[] = []
    const skipped: SkippedChanges[] = []
    listener = new ReplicationListener({ databaseUrl: databaseUrl!, slotName: SLOT, pollInterval: 100 })
    listener.onChange((change: WalChange) => {
      if (change.table === TABLE) notes.push(change.newRecord?.["note"])
    })
    listener.onChangesSkipped((range) => void skipped.push(range))
    await listener.start()
    return { notes, skipped }
  }

  const write = (note: string): Promise<unknown> =>
    admin.query(`INSERT INTO public.${TABLE} (note) VALUES ($1)`, [note])

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: databaseUrl })
    await admin.connect()
    await admin.query(`DROP TABLE IF EXISTS public.${TABLE}`)
    await admin.query(`CREATE TABLE public.${TABLE} (id serial PRIMARY KEY, note text)`)
    await dropSlot()
  })

  afterEach(async () => {
    await listener?.stop()
    listener = null
    await dropSlot()
    await limitSlotWal(null)
    vi.restoreAllMocks()
  })

  afterAll(async () => {
    await admin.query(`DROP TABLE IF EXISTS public.${TABLE}`)
    await admin.end()
  })

  it("is replaced on connecting, reported once, and later changes arrive", async () => {
    await createSlot(admin, SLOT)
    await invalidateSlot()

    const { notes, skipped } = await listen()
    await write("after")
    await until("the change made afterwards", () => notes.includes("after"))

    expect(notes, "nothing from before the new slot").toEqual(["after"])
    expect(skipped).toHaveLength(1)
    expect(skipped[0]?.from).not.toBe(skipped[0]?.to)
    expect(await walStatus()).not.toBe("lost")
  }, 90_000)

  it("is replaced under a running listener, reported once, and later changes arrive", async () => {
    const errors = vi.spyOn(console, "error")
    const { notes, skipped } = await listen()
    // A schema push holds the slot unread, which is how a running service falls behind.
    await admin.query("SELECT pg_advisory_lock($1, $2)", [SCHEMA_PUSH_LOCK_CLASSID, SCHEMA_PUSH_LOCK_OBJID])
    try {
      await new Promise((resolve) => setTimeout(resolve, 500))
      await invalidateSlot()
    } finally {
      await admin.query("SELECT pg_advisory_unlock($1, $2)", [SCHEMA_PUSH_LOCK_CLASSID, SCHEMA_PUSH_LOCK_OBJID])
    }

    await until("the gap to be reported", () => skipped.length > 0)
    await write("after")
    await until("the change made afterwards", () => notes.includes("after"))

    expect(notes).toEqual(["after"])
    expect(skipped).toHaveLength(1)
    expect(errors.mock.calls.map((call) => String(call[0]))).toEqual([expect.stringContaining("was lost")])
  }, 90_000)

  it("is not what a slot that is only behind is: that one is kept and read", async () => {
    await createSlot(admin, SLOT)
    await write("waiting")
    await admin.query("SELECT pg_switch_wal()")
    await admin.query("CHECKPOINT")

    const { notes, skipped } = await listen()
    await until("the change that was waiting", () => notes.includes("waiting"))

    expect(skipped).toEqual([])
  }, 60_000)
})
