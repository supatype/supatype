import pg from "pg"
import type { WalChange, ChangeEvent } from "./types.js"
import { isSchemaPushLockHeld } from "./schema-push-lock.js"
import { isTransientConnectionError, withDatabaseRetry } from "./db-retry.js"
import { exactColumnsOf, valueForColumn, type ExactColumns } from "./exact-columns.js"
import { isoTimestamptz } from "./column-values.js"
import { isArrayOf, isShape, isString, isUnknown, optional, type FromShape } from "./json.js"
import {
  RealtimeUnsupportedError,
  unsupportedRealtimeReason,
  type UnsupportedReason,
} from "./capability.js"
import { createSlot, dropLostSlot, slotExists, type LostSlot } from "./replication-slot.js"
import { CONNECTION_SETTINGS, destroyConnection, endOrDestroy } from "./db-connection.js"
import { PROBE_AFTER_MS, readBackendId, watchBackend, type BackendId } from "./replication-liveness.js"

const { Client } = pg

/**
 * How the slot is read, as a constant so the options are a contract rather than a detail.
 *
 * `numeric-data-types-as-string` is the one that matters: without it wal2json emits numerics as
 * JSON numbers, and `JSON.parse` rounds a bigint past 2^53 to its even neighbour and flattens a
 * numeric's scale before any code here can see the value. With it every numeric arrives as a
 * string and `valueForColumn` hands the ordinary ones back as numbers.
 *
 * `format-version` 2 writes one row per change, with a begin row before a transaction's changes
 * and a commit row after them. Format 1 wrote a whole transaction as one JSON document, built in
 * the backend's memory: on 3 Dec 2026 one 103,000 row update became a document too large to hand
 * over, the read failed the same way every 8 seconds, and the backend grew until Postgres was
 * killed for memory 35 times.
 *
 * `include-lsn` puts `nextlsn` on the begin row, which is where the transaction's commit ends. It
 * is what a change is placed against a join's position with (`committedBefore`), and having it on
 * the begin row is what lets each change be handed on as it is read, with no need to hold a
 * transaction until its commit row arrives.
 *
 * `actions` leaves out truncates, which name no row. A `pg_logical_emit_message` row still arrives
 * (the option does not cover it) and is read as no change.
 */
export const SLOT_READ_QUERY =
  "SELECT data FROM pg_logical_slot_get_changes($1, NULL, NULL, " +
  "'format-version', '2', 'actions', 'insert,update,delete', 'include-lsn', 'on', " +
  "'include-timestamp', 'on', 'include-pk', 'on', 'numeric-data-types-as-string', '1')"

/**
 * The slot is read through a cursor, this many rows at a time.
 *
 * Postgres hands a transaction over whole however it is asked: the `upto_nchanges` argument is
 * only checked at a commit, so a limit of 5 on a 50,000 row transaction returns all 50,000 (measured
 * on supatype/postgres 17.2.18). A plain query would then hold every row in this process at once.
 * The cursor leaves them in the database's temporary file and brings a page at a time.
 */
export const SLOT_PAGE_ROWS = 500
const SLOT_CURSOR = "supatype_realtime_read"
const DECLARE_SLOT_CURSOR = `DECLARE ${SLOT_CURSOR} NO SCROLL CURSOR FOR ${SLOT_READ_QUERY}`
const FETCH_SLOT_PAGE = `FETCH ${SLOT_PAGE_ROWS} FROM ${SLOT_CURSOR}`

/**
 * Timeouts a role may carry that the slot's own session cannot work under.
 *
 * One read decodes a whole transaction before its first row comes back, and skipping an unreadable
 * one decodes it again. Neither is a runaway statement, and a role default sized for API queries (30
 * seconds on Supatype Cloud) would cancel both on exactly the transactions this has to survive.
 *
 * The cursor's transaction sits idle while a page is delivered. A session ended for that loses the
 * pages it had not fetched, and the slot has already moved past them.
 */
const SLOT_SESSION_SETTINGS = "SET statement_timeout = 0; SET idle_in_transaction_session_timeout = 0"

/** Where the slot has confirmed up to, as text, to tell one failed read's position from another's. */
const SLOT_POSITION_QUERY =
  "SELECT confirmed_flush_lsn::text AS position FROM pg_replication_slots WHERE slot_name = $1"

/** Move the slot to the end of the flushed WAL, discarding everything it had not yet handed over. */
const SLOT_SKIP_QUERY =
  "SELECT end_lsn::text AS position FROM pg_replication_slot_advance($1, pg_current_wal_flush_lsn())"

/**
 * How many reads may fail at one slot position before what is there is skipped.
 *
 * A read that fails without moving the slot fails the same way on the next attempt: nothing about
 * the WAL it has to decode has changed. Retried forever, that held the slot, and every change
 * behind it, until an operator advanced it by hand.
 */
export const MAX_FAILED_READS = 3
const FIRST_READ_RETRY_MS = 1_000
const MAX_READ_RETRY_MS = 30_000

/**
 * What was missed, when a slot position could not be read or the slot itself was lost: both ends as
 * Postgres wrote them.
 */
export interface SkippedChanges {
  from: string | null
  to: string | null
}

/**
 * Whether the slot is behind the WAL, asked before every read of it: 0.9.1 release test RB8.
 *
 * Each `pg_logical_slot_get_changes` makes Postgres log `starting logical decoding for slot` and
 * `logical decoding found consistent point`, each with a DETAIL and a STATEMENT line, whether or
 * not there is anything to decode. At one read every 100 ms an idle stack wrote about 0.8 GB of log
 * a day. This query logs nothing, and when it says the slot has confirmed everything flushed there
 * is nothing a read could return, so the read is skipped and subscribers wait no longer.
 *
 * Flushed rather than written, because the read decodes up to the flush position and no further.
 * A standby cannot report a flush position and is always read. `log_min_messages` was not an
 * option: Postgres ranks LOG above ERROR in the server log, so only `fatal` drops these lines, and
 * that would drop this connection's errors with them.
 */
export const SLOT_BEHIND_QUERY =
  "SELECT CASE WHEN pg_is_in_recovery() THEN true " +
  "ELSE confirmed_flush_lsn < pg_current_wal_flush_lsn() END AS behind " +
  "FROM pg_replication_slots WHERE slot_name = $1"

export interface ReplicationConfig {
  databaseUrl: string
  slotName: string
  publicationName?: string | undefined
  pollInterval: number
  /** How long a poll may be outstanding before the database is asked after its backend. */
  probeAfterMs?: number | undefined
}

/**
 * Postgres logical replication listener using wal2json.
 *
 * Polls the replication slot at a configurable interval and emits
 * parsed change events via callback.
 *
 * While a schema push holds the shared advisory lock, polls are skipped so
 * WAL decoding does not race DDL (WebSocket server stays up).
 */
export class ReplicationListener {
  private config: ReplicationConfig
  private client: pg.Client | null = null
  /** The server's side of `client`, or null when the database did not say. */
  private backend: BackendId | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false
  private stopped = false
  private reconnecting = false
  private unsupported: UnsupportedReason | null = null
  private pollInFlight = false
  private onChangeCallback: ChangeHandler | null = null
  private onSkipCallback: ((skipped: SkippedChanges) => void) | null = null
  private failedReads = 0
  private failedAt: string | null = null
  private nextReadAt = 0
  /** Whether this process has had a slot: one missing after that means changes were missed. */
  private hadSlot = false
  /** A lost slot not yet reported, kept until its replacement exists. */
  private lost: LostSlot | null = null
  private failedRecoveries = 0
  private onSchemaChangeCallback: (() => void) | null = null
  private sawSchemaPush = false

  constructor(config: ReplicationConfig) {
    this.config = config
  }

  /**
   * Register the change handler. A handler that returns a promise is waited for a page of rows at a
   * time, so a large transaction is delivered at the pace it can be, not queued whole in memory.
   */
  onChange(callback: ChangeHandler): void {
    this.onChangeCallback = callback
  }

  /** Fired when changes were missed: a slot position could not be read, or the slot was lost. */
  onChangesSkipped(callback: (skipped: SkippedChanges) => void): void {
    this.onSkipCallback = callback
  }

  /** Fired once after a schema push releases the decode lock. */
  onSchemaChange(callback: () => void): void {
    this.onSchemaChangeCallback = callback
  }

  /** True once a connection is established and the slot exists. */
  isConnected(): boolean {
    return this.running && this.client !== null
  }

  /**
   * Why realtime cannot run on this database, or null when it can.
   *
   * Set when slot creation fails for a reason no amount of retrying fixes, `wal_level`, a missing
   * `wal2json`, a role without `REPLICATION`. The service stays up and reports this rather than
   * exiting, because the rest of the stack is unaffected and the operator's database may simply not
   * offer the feature.
   */
  unsupportedReason(): UnsupportedReason | null {
    return this.unsupported
  }

  /**
   * Connect to Postgres and ensure the replication slot exists.
   *
   * The connection is retried while it is unreachable rather than throwing, which used to take the
   * whole process down. The `db` healthcheck made that survivable in a Compose stack; an external
   * database has no container to wait on, and no healthcheck ever covered a database that restarts
   * under a running service. A non-connection failure, a slot that cannot be created because
   * `wal_level` is wrong, say, still propagates, because that is a message the operator needs.
   */
  async start(): Promise<void> {
    this.stopped = false
    await withDatabaseRetry(() => this.connect(), {
      label: "realtime replication",
      shouldContinue: () => !this.stopped,
    })

    this.running = true
    this.timer = setInterval(() => {
      void this.poll()
    }, this.config.pollInterval)

    // Run an initial poll immediately
    void this.poll()
  }

  /**
   * One attempt at a usable connection: connect, then make sure the slot exists.
   *
   * Both halves belong to the same attempt. A connection that succeeds and then drops during slot
   * creation leaves a client that cannot be polled, so the retry has to cover the pair.
   */
  private async connect(): Promise<void> {
    // No query timeout: a read decodes a whole transaction before its first row, however long that
    // takes. A dead database is noticed by asking after this backend instead (`whileWatched`).
    const client = new Client({ connectionString: this.config.databaseUrl, ...CONNECTION_SETTINGS })
    client.on("error", (err) => {
      console.error("[realtime] replication connection error:", err)
      // While connecting, the attempt's own retry handles it.
      if (this.running && this.client === client) this.scheduleReconnect()
    })
    await client.connect()
    this.client = client

    try {
      // The slot, and deliberately not a publication.
      //
      // This used to run `CREATE PUBLICATION … FOR ALL TABLES` first, which **requires superuser**:
      // the strictest privilege anywhere in this service, and one managed Postgres (RDS, Cloud SQL)
      // does not grant. It was the single biggest reason realtime could not run against a database
      // Supatype does not own. And it did nothing: `wal2json` decodes from the *slot*, publications
      // are a `pgoutput` concept, and nothing here consulted `pg_publication` after creating it.
      //
      // Reinstate only alongside a decoder that consumes a publication, and expect to have to answer
      // the superuser question then. `publicationName` stays in the config for that eventuality.

      this.backend = await readBackendId(client)
      await this.whileWatched(client, async () => {
        await client.query(SLOT_SESSION_SETTINGS)
        await this.ensureSlot(client)
      })
    } catch (err) {
      // Leave no half-open client behind for the next attempt to trip over.
      this.client = null
      await endOrDestroy(client).catch(() => {})

      // A database that cannot do logical decoding is not a transient failure and not a crash
      // either. Record the reason and stop trying; the caller keeps the service up.
      const reason = unsupportedRealtimeReason(err)
      if (reason) {
        this.unsupported = reason
        this.stopped = true
        console.error(
          `[realtime] disabled: ${reason}. Subscriptions are unavailable; the rest of the stack is ` +
            "unaffected. Run `supatype db check` for the remediation, or set " +
            "database.external.realtime: false to stop starting this service.",
        )
        throw new RealtimeUnsupportedError(reason, err)
      }
      throw err
    }
  }

  /**
   * Run `work` on `client`, dropping the connection if it is still waiting when the database says it
   * has no such backend. The work then fails as on any lost connection.
   */
  private async whileWatched<T>(client: pg.Client, work: () => Promise<T>): Promise<T> {
    const backend = this.backend
    if (backend === null) return work()
    const stopWatching = watchBackend({
      databaseUrl: this.config.databaseUrl,
      backend,
      afterMs: this.config.probeAfterMs ?? PROBE_AFTER_MS,
      onGone: () => {
        console.error(`[realtime] replication backend ${backend.pid} is gone; dropping its connection`)
        destroyConnection(client)
      },
    })
    try {
      return await work()
    } finally {
      stopWatching()
    }
  }

  /**
   * Re-establish a connection that has died under a running service.
   *
   * Without this, a database restart left realtime up and holding WebSocket clients while `poll()`
   * logged the same error every interval forever, subscribers saw silence, not an error, which is
   * the worst of the available outcomes. Idempotent, because both the client's `error` event and the
   * next poll will usually notice the same failure.
   */
  private scheduleReconnect(): void {
    if (this.stopped || this.reconnecting) return
    this.reconnecting = true
    this.running = false

    const dead = this.client
    this.client = null

    // Destroyed rather than ended: a server that is gone never closes its side.
    if (dead) destroyConnection(dead)

    void (async () => {
      try {
        await withDatabaseRetry(() => this.connect(), {
          label: "realtime replication (reconnect)",
          shouldContinue: () => !this.stopped,
        })
        if (!this.stopped) {
          this.running = true
          console.log("[realtime] replication reconnected")
        }
      } catch (err) {
        // A non-transient failure, or a shutdown mid-retry. Either way polling stays off and the
        // readiness probe reports it rather than the service pretending to be subscribed.
        console.error("[realtime] replication could not be re-established:", err)
      } finally {
        this.reconnecting = false
      }
    })()
  }

  /** Stop polling and disconnect. */
  async stop(): Promise<void> {
    this.stopped = true
    this.running = false
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    if (this.client) {
      await endOrDestroy(this.client)
      this.client = null
    }
  }

  /**
   * A slot to read when connecting.
   *
   * On the first one a failure is about what the database can do, so it is thrown. Once there is or
   * was a slot, a failure to restore it is left to the poll: its next read fails against the lost or
   * missing slot and restores it, with a growing wait.
   */
  private async ensureSlot(client: pg.Client): Promise<void> {
    const { slotName } = this.config
    if (!this.hadSlot && !(await slotExists(client, slotName))) {
      await createSlot(client, slotName)
      this.hadSlot = true
      return
    }
    this.hadSlot = true
    try {
      await this.restoreSlot(client)
    } catch (err) {
      this.backOffRecovery(err)
    }
  }

  /** Replace a slot that was invalidated or has gone. True when changes were missed and reported. */
  private async restoreSlot(client: pg.Client): Promise<boolean> {
    const { slotName } = this.config
    const dropped = await dropLostSlot(client, slotName)
    if (dropped) this.lost = dropped
    if (!(await slotExists(client, slotName))) {
      await createSlot(client, slotName)
      this.lost ??= { reason: "it no longer existed", position: null }
    }
    // Still there and not dropped: a lost slot another session holds, or a slot that is fine.
    if (this.lost === null) return false
    await this.reportLostSlot(client, this.lost)
    return true
  }

  /** Say, once, that the slot was replaced: after the new one exists, so a re-read misses nothing. */
  private async reportLostSlot(client: pg.Client, lost: LostSlot): Promise<void> {
    // A position that cannot be asked for must not hold the report back.
    const to = await this.slotPosition(client, SLOT_POSITION_QUERY).catch(() => null)
    this.lost = null
    this.clearFailedReads()
    console.error(
      `[realtime] replication slot "${this.config.slotName}" was lost (${lost.reason}) at ` +
        `${positionText(lost.position)}; its replacement starts at ${positionText(to)}. ` +
        "Subscribers did not receive the changes in between.",
    )
    this.onSkipCallback?.({ from: lost.position, to })
  }

  /**
   * Whether the WAL holds anything the slot has not confirmed, so reading it can return changes.
   *
   * Unknown is answered yes (no such slot, a position Postgres did not give), so the read runs and
   * reports whatever is wrong with the slot, as it did before this check existed.
   */
  private async slotIsBehind(client: pg.Client): Promise<boolean> {
    const result = await client.query<{ behind: boolean | null }>(SLOT_BEHIND_QUERY, [this.config.slotName])
    return result.rows[0]?.behind !== false
  }

  private async poll(): Promise<void> {
    if (!this.running || !this.client || !this.onChangeCallback) return
    if (this.pollInFlight) return
    this.pollInFlight = true
    const client = this.client
    const onChange = this.onChangeCallback

    try {
      await this.whileWatched(client, () => this.pollOnce(client, onChange))
    } catch (err) {
      // Stopped while this poll waited on its query: the stop ended the connection, which is the
      // error, so it is expected. Native dev's Ctrl+C printed it with a stack (local test round 4).
      if (this.stopped) return
      // Log but don't crash, replication errors are recoverable
      console.error("[realtime] replication poll error:", err)
      // A lost connection is not recoverable by polling it again, which is what used to happen:
      // the same error every interval, forever, while subscribers saw silence.
      if (isTransientConnectionError(err) && this.client === client) this.scheduleReconnect()
    } finally {
      this.pollInFlight = false
    }
  }

  /** One poll: stand aside for a schema push, then read the slot if it holds anything. */
  private async pollOnce(client: pg.Client, onChange: ChangeHandler): Promise<void> {
    if (await isSchemaPushLockHeld(client)) {
      this.sawSchemaPush = true
      return
    }

    // The lock has just been released, so the push has committed. Field rules are read
    // from security labels and cached, and this is the moment that cache is stale.
    if (this.sawSchemaPush) {
      this.sawSchemaPush = false
      this.onSchemaChangeCallback?.()
    }

    if (Date.now() < this.nextReadAt) return
    if (!(await this.slotIsBehind(client))) return

    await this.readOrRecover(client, onChange)
  }

  /** Read the slot; a read the database refuses is counted against its position, not thrown. */
  private async readOrRecover(client: pg.Client, onChange: ChangeHandler): Promise<void> {
    try {
      await this.readSlot(client, onChange)
      this.clearFailedReads()
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined)
      if (this.stopped || isTransientConnectionError(err)) throw err
      await this.recoverFailedRead(client, err)
    }
  }

  /** Replace a lost slot, or count the failure against its position. Either failing backs off. */
  private async recoverFailedRead(client: pg.Client, err: unknown): Promise<void> {
    try {
      if (await this.restoreSlot(client)) return
      await this.afterFailedRead(client, err)
    } catch (recoveryError) {
      this.backOffRecovery(recoveryError)
    }
  }

  /**
   * A recovery step the database refused is tried again later, never on the next poll. A lost
   * connection or a stop is thrown on instead, for the connection's own retry.
   */
  private backOffRecovery(err: unknown): void {
    if (this.stopped || isTransientConnectionError(err)) throw err
    this.failedRecoveries++
    const delay = readRetryDelayMs(this.failedRecoveries)
    this.nextReadAt = Date.now() + delay
    console.error(`[realtime] replication recovery failed, trying again in ${delay}ms:`, err)
  }

  /**
   * Everything the slot holds, a page of rows at a time, each page delivered before the next is
   * fetched. The first fetch is the one that decodes, and the one that fails when a transaction
   * cannot be handed over; the slot has not moved when it does.
   */
  private async readSlot(client: pg.Client, onChange: ChangeHandler): Promise<void> {
    const decoder = new SlotRowDecoder()
    await client.query("BEGIN")
    await client.query(DECLARE_SLOT_CURSOR, [this.config.slotName])
    for (;;) {
      const page = await client.query<{ data: string }>(FETCH_SLOT_PAGE)
      await deliverPage(page.rows, decoder, onChange)
      if (page.rows.length < SLOT_PAGE_ROWS) break
    }
    await client.query("COMMIT")
  }

  /**
   * Count a failed read against the slot's position, wait longer before the next, and after
   * {@link MAX_FAILED_READS} at one position give up on what is there.
   */
  private async afterFailedRead(client: pg.Client, err: unknown): Promise<void> {
    const position = await this.slotPosition(client, SLOT_POSITION_QUERY)
    if (position !== this.failedAt) this.failedReads = 0
    this.failedAt = position
    this.failedReads++
    console.error(
      `[realtime] replication read failed at ${positionText(position)} ` +
        `(attempt ${this.failedReads} of ${MAX_FAILED_READS}):`,
      err,
    )
    if (this.failedReads < MAX_FAILED_READS) {
      this.nextReadAt = Date.now() + readRetryDelayMs(this.failedReads)
      return
    }
    await this.skipUnreadable(client, position)
  }

  /**
   * Move the slot past changes that cannot be read, and say so.
   *
   * Everything pending goes, not only the transaction at fault: nothing here can tell where that
   * one ends without the read that fails. The alternative was the slot held where it was, every
   * later change undelivered behind it and the WAL kept for it growing, until someone advanced it
   * by hand, which drops the same changes hours later.
   */
  private async skipUnreadable(client: pg.Client, from: string | null): Promise<void> {
    const to = await this.slotPosition(client, SLOT_SKIP_QUERY)
    this.clearFailedReads()
    console.error(
      `[realtime] changes between ${positionText(from)} and ${positionText(to)} could not be ` +
        "read and were skipped. Subscribers did not receive them.",
    )
    this.onSkipCallback?.({ from, to })
  }

  /** Forget the failures counted: the slot was read, skipped forward or replaced. */
  private clearFailedReads(): void {
    this.failedReads = 0
    this.failedAt = null
    this.nextReadAt = 0
    this.failedRecoveries = 0
  }

  /** The one `position` a slot query returns, or null when it returned none. */
  private async slotPosition(client: pg.Client, query: string): Promise<string | null> {
    const result = await client.query<{ position: string | null }>(query, [this.config.slotName])
    return result.rows[0]?.position ?? null
  }
}

/**
 * How long to wait after the nth failed read of a position, or the nth failed recovery, doubling
 * from a second.
 *
 * Not `withDatabaseRetry`: that sleeps inside its own loop and retries only a lost connection. This
 * is a time the poll checks, so the schema push lock and a stop are still seen while it waits.
 */
function readRetryDelayMs(failedReads: number): number {
  return Math.min(FIRST_READ_RETRY_MS * 2 ** (failedReads - 1), MAX_READ_RETRY_MS)
}

/** A WAL position for a log line. */
function positionText(position: string | null): string {
  return position ?? "an unknown position"
}

/**
 * What a change is handed to. A promise it returns is waited for before the next page is fetched;
 * anything else it returns is ignored, so a handler that only collects changes is one too.
 */
export type ChangeHandler = (change: WalChange) => unknown

/** Hand one page's changes on, and wait for those that are still being delivered. */
async function deliverPage(rows: readonly { data: string }[], decoder: SlotRowDecoder, onChange: ChangeHandler): Promise<void> {
  const delivering: unknown[] = []
  for (const row of rows) {
    const change = decoder.read(row.data)
    if (change !== null) delivering.push(onChange(change))
  }
  // One subscriber's failed delivery is that delivery's to report; it does not end the read.
  for (const outcome of await Promise.allSettled(delivering)) {
    if (outcome.status === "rejected") console.error("[realtime] change delivery failed:", outcome.reason)
  }
}

/**
 * Turns the slot's rows into changes, in the order they are read.
 *
 * One per read of the slot. It remembers which transaction the rows belong to, because the begin
 * row is the only one that says where that transaction's commit ends, and its changes may arrive
 * pages later.
 *
 * Exported because the interesting behaviour is in here rather than in the polling around it:
 * which columns survive as exact strings, and which are handed back as numbers.
 */
export class SlotRowDecoder {
  private commitLsn: bigint | null = null

  /** The change a row carries, or null for one that carries none: a begin, a commit, a message. */
  read(data: string): WalChange | null {
    const row = slotRowOf(data)
    if (row === null) return null
    if (row.action === "B") this.commitLsn = row.nextlsn === undefined ? null : lsnValue(row.nextlsn)
    if (row.action === "C") this.commitLsn = null
    const event = ROW_EVENTS[row.action]
    if (event === undefined || !isRowChange(row)) return null
    return changeFromRow(row, event, this.commitLsn)
  }
}

/** One slot row as JSON, or null (and a log line) for text that is not a wal2json row. */
function slotRowOf(data: string): SlotRow | null {
  try {
    const parsed = JSON.parse(data)
    if (isSlotRow(parsed)) return parsed
  } catch {
    // Reported below, with the text that was not JSON.
  }
  console.error("[realtime] failed to parse wal2json data:", data)
  return null
}

/** A WAL position as a number, from Postgres's `X/Y` hex text, or null when it is not one. */
export function lsnValue(text: string): bigint | null {
  const match = /^([0-9A-Fa-f]{1,8})\/([0-9A-Fa-f]{1,8})$/.exec(text)
  if (match === null) return null
  return (BigInt(`0x${match[1]}`) << 32n) | BigInt(`0x${match[2]}`)
}

/**
 * Whether `change` was committed at or before `position`, the WAL insert position read when a join
 * was taken, so the join is not owed it. 0.9.2 release test (N-S5).
 *
 * The slot row's position is where its commit record ends. A transaction that committed before the
 * position was read ends at or before it; one that commits afterwards writes its commit record past
 * it, and so ends after it. A change or a join that cannot be placed is never withheld: either
 * position is absent when it could not be read as one.
 */
export function committedBefore(change: WalChange, position: bigint | undefined): boolean {
  return change.commitLsn !== undefined && position !== undefined && change.commitLsn <= position
}

/** One row change as a change, with its values and their exactness resolved from the types. */
function changeFromRow(row: RowChange, event: ChangeEvent, commitLsn: bigint | null): WalChange {
  return {
    schema: row.schema,
    table: row.table,
    event,
    newRecord: event !== "DELETE" ? recordOf(row.columns) : null,
    oldRecord: event !== "INSERT" ? recordOf(row.identity) : null,
    // Declared by the database rather than inferred from the value, so a bigint that happens to be
    // small is still described as one and reaches the subscriber as a bigint.
    exactColumns: { ...exactColumnsIn(row.identity), ...exactColumnsIn(row.columns) },
    columnTypes: { ...columnTypesOf(row.identity), ...columnTypesOf(row.columns) },
    // wal2json writes the commit time in Postgres's text form; subscribers get ISO 8601, as for columns.
    commitTimestamp: row.timestamp === undefined ? new Date().toISOString() : isoTimestamptz(row.timestamp),
    ...(commitLsn !== null && { commitLsn }),
  }
}

/** Which of these columns carry exact strings, from the types the row declares for them. */
function exactColumnsIn(columns: SlotColumn[] | undefined): ExactColumns {
  if (!columns) return {}
  return exactColumnsOf(
    columns.map((column) => column.name),
    columns.map((column) => column.type),
  )
}

/** Column name to declared type, for whichever columns the row sent. */
function columnTypesOf(columns: SlotColumn[] | undefined): Record<string, string> {
  const declared: Record<string, string> = {}
  for (const column of columns ?? []) declared[column.name] = column.type
  return declared
}

/** The row these columns describe, or null when the row sent none. */
function recordOf(columns: SlotColumn[] | undefined): Record<string, unknown> | null {
  if (!columns) return null
  const record: Record<string, unknown> = {}
  for (const column of columns) record[column.name] = valueForColumn(column.value, column.type)
  return record
}

// ─── wal2json types ──────────────────────────────────────────────────────────

/** Any row of format 2: `action` says which kind, and only a begin row carries `nextlsn`. */
const SLOT_ROW = { action: isString, nextlsn: optional(isString) } as const

type SlotRow = FromShape<typeof SLOT_ROW>

const isSlotRow = isShape(SLOT_ROW)

/** A column as format 2 writes it: its declared type beside every value, where format 1 kept three parallel arrays. */
const SLOT_COLUMN = { name: isString, type: isString, value: optional(isUnknown) } as const

type SlotColumn = FromShape<typeof SLOT_COLUMN>

const isSlotColumns = isArrayOf(isShape(SLOT_COLUMN))

/**
 * An insert, update or delete. `columns` is the row as it now is, `identity` the old row as far as
 * the table's replica identity records it. A begin, a commit or a `pg_logical_emit_message` row
 * names no table and is not one.
 */
const ROW_CHANGE = {
  schema: isString,
  table: isString,
  timestamp: optional(isString),
  columns: optional(isSlotColumns),
  identity: optional(isSlotColumns),
} as const

type RowChange = FromShape<typeof ROW_CHANGE>

const isRowChange = isShape(ROW_CHANGE)

/** The actions that are row changes. Any other (`B`, `C`, `M`, `T`) is none. */
const ROW_EVENTS: Readonly<Record<string, ChangeEvent | undefined>> = { I: "INSERT", U: "UPDATE", D: "DELETE" }
