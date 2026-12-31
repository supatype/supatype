import pg from "pg"
import type { JwtClaims } from "./auth.js"
import type { WalChange } from "./types.js"
import {
  CatalogMismatch,
  FieldMaskCatalog,
  maskRecordWithReport,
  quotePredicateRef,
  type MaskingTier,
  type PredicateRef,
  type ReadMasks,
  type RedactedColumns,
} from "./field-mask.js"
import { TableCatalog, type TableShape } from "./table-catalog.js"
import { logDrop, sqlState, type DropSeverity } from "./drop-log.js"
import type { LogLevel } from "./env.js"
import type { ChannelDatabase, Queryable } from "./channel-db.js"
import { SESSION_QUERY_TIMEOUT_MS, SESSION_STATEMENT_TIMEOUT_MS, type SessionSource } from "./session-check.js"

const { Pool } = pg

/** Identifiers reach SQL quoted, never interpolated bare. */
function quoteIdentifier(value: string): string {
  return `"${value.replace(/"/g, '""')}"`
}

function relationOf(change: WalChange): string {
  return `${quoteIdentifier(change.schema)}.${quoteIdentifier(change.table)}`
}

/** Why a change was withheld from a subscriber. */
export interface Refusal {
  severity: DropSeverity
  reason: string
}

/** A change to send and which of its columns were masked on the way. */
interface Sendable {
  send: WalChange
  redacted: RedactedColumns
}

type Verdict = Sendable | Refusal

/** What one subscriber gets of one change: the masked change, or why it gets nothing. */
export type DeliveryVerdict = Sendable | { refused: Refusal }

const NOTHING_REDACTED: RedactedColumns = { old: [], new: [] }

/** How long a channel rule may run, in milliseconds, as the text `set_config` takes. */
const CHANNEL_CHECK_TIMEOUT_MS = "5000"

/** The role the catalog reads run as: the one the engine grants the channel functions to, and the login can SET ROLE to. */
const CATALOG_ROLE = "authenticated"

/** At most this many connections judge changes for inspectors, so they never crowd out subscribers. */
const INSPECT_POOL_MAX = 2

const denied = (reason: string): Refusal => ({ severity: "denied", reason })
const failed = (reason: string): Refusal => ({ severity: "failed", reason })

/** What a table's changes are judged with, read before the subscriber's transaction opens. */
interface TableRules {
  tier: MaskingTier
  masks: ReadMasks
  shape: TableShape
}

/**
 * RLS-aware event filter.
 *
 * Before sending a change event to a subscriber, we verify they have access to the record as the
 * subscriber's role, with their JWT claims set via `set_config('request.jwt.claims', ...)`, so
 * realtime respects the same rules that protect the REST API.
 */
export class RlsFilter implements ChannelDatabase, SessionSource {
  private pool: pg.Pool
  /** The inspector's own connections, opened on first use: see {@link inspectAs}. */
  private inspectPool: pg.Pool | null = null
  private fieldMasks: FieldMaskCatalog
  private tables: TableCatalog

  /** `logLevel` decides whether a change the rules withheld is logged (see `drop-log.ts`). */
  constructor(
    private databaseUrl: string,
    private logLevel: LogLevel = "info",
  ) {
    this.pool = new Pool({
      connectionString: databaseUrl,
      max: 10,
    })
    this.pool.on("error", (err) => {
      console.error("[realtime] rls pool error:", err)
    })
    this.tables = new TableCatalog(this.pool)
    this.fieldMasks = new FieldMaskCatalog(this.pool, this.tables)
  }

  /** Drop the cached field rules and table shapes, called when a schema push completes. */
  invalidateCatalogs(): void {
    this.fieldMasks.invalidate()
    this.tables.invalidate()
  }

  /** The kind of relation `schema.table` is, or null when there is none: asked before a join is acknowledged. */
  relationKind(schema: string, table: string): Promise<string | null> {
    return this.tables.relationKind(schema, table)
  }

  /**
   * Whether `role` may read `schema.table` at all. Every change to a table its role cannot read is
   * withheld from a subscriber, so a join for one would stay silent for good (R2-S8). Not cached: a
   * GRANT takes effect at the next join.
   *
   * Tier 2 gives the API roles nothing on a model table: they read its api view, and a change
   * reaches them through the engine's `can_read_<table>`, which delivery runs as them. A table with
   * that predicate is readable there without SELECT on it.
   */
  async canRead(role: string, schema: string, table: string): Promise<boolean> {
    if ((await this.fieldMasks.tier()) === "views" && (await this.tables.shape(schema, table)).readPredicate !== null) {
      return true
    }
    const result = await this.pool.query<{ ok: boolean }>(
      "SELECT has_table_privilege($1, format('%I.%I', $2::text, $3::text), 'SELECT') AS ok",
      [role, schema, table],
    )
    return result.rows[0]?.ok === true
  }

  /**
   * The WAL insert position now, read when a join is taken, so changes committed before it are not
   * delivered to it (N-S5). Fails on a standby, which cannot report one.
   */
  async walPosition(): Promise<string | null> {
    const result = await this.pool.query<{ lsn: string | null }>("SELECT pg_current_wal_insert_lsn()::text AS lsn")
    return result.rows[0]?.lsn ?? null
  }

  /**
   * The ids among `ids` whose session is live, as the auth server answers. See `SessionCheck`.
   *
   * In a transaction for the statement timeout, so that a lock on the sessions table does not leave
   * one connection after another waiting on it.
   */
  async liveSessions(ids: string[]): Promise<ReadonlySet<string>> {
    const query: pg.QueryConfig & { query_timeout: number } = {
      text: "SELECT id::text AS id FROM auth.live_sessions($1::uuid[]) AS id",
      values: [ids],
      query_timeout: SESSION_QUERY_TIMEOUT_MS,
    }
    const client = await this.pool.connect()
    try {
      await client.query("BEGIN")
      await client.query("SELECT set_config('statement_timeout', $1, true)", [String(SESSION_STATEMENT_TIMEOUT_MS)])
      const result = await client.query<{ id: string }>(query)
      await client.query("COMMIT")
      client.release()
      return new Set(result.rows.map((row) => row.id))
    } catch (err) {
      // Closed rather than returned: it may still be waiting on the statement that failed.
      client.release(true)
      throw err
    }
  }

  /** Read from the catalog, which answers "no" without an error for a function that is not there. */
  async canAskSessions(): Promise<boolean> {
    const result = await this.pool.query<{ ok: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'auth' AND p.proname = 'live_sessions'
            AND has_schema_privilege(n.oid, 'USAGE') AND has_function_privilege(p.oid, 'EXECUTE')) AS ok`,
    )
    return result.rows[0]?.ok === true
  }

  /** Which columns of a table carry a read restriction, for filter safety checks. */
  async maskedColumns(schema: string, table: string): Promise<Set<string>> {
    try {
      return new Set((await this.fieldMasks.readMasks(schema, table)).keys())
    } catch {
      // Unknown means "treat every filter as unsafe", which costs a round trip rather
      // than leaking one.
      return new Set(["*"])
    }
  }

  /**
   * Whether a subscriber may see a change, and what it looks like once their field rules
   * are applied.
   *
   * Returns the change to send, or `null` to drop it. Deliberately not a boolean plus a
   * separate masking step: the only value a caller can obtain is the masked one, so a
   * dispatch path cannot forget to mask and send the real column instead.
   *
   * A drop is logged with its reason (see `drop-log.ts`), never with row data: every failure, and
   * at debug every denial too.
   */
  async visibleChange(
    claims: JwtClaims | null,
    change: WalChange,
  ): Promise<WalChange | null> {
    const verdict = await this.judgeForDelivery(claims, change)
    if ("send" in verdict) return verdict.send
    this.logRefusal(claims, change, verdict.refused)
    return null
  }

  /**
   * {@link visibleChange} without the logging, and with the detail it drops: which columns were
   * masked, or why nothing is sent. The delivery path logs the refusal itself, through
   * {@link logRefusal}, so the drop log reads exactly as it did.
   */
  async judgeForDelivery(claims: JwtClaims | null, change: WalChange): Promise<DeliveryVerdict> {
    return asDelivery(await this.judge(this.pool, claims, change))
  }

  /**
   * The change as `claims` would receive it, for the inspector's `viewer` view.
   *
   * The same judgement a subscriber gets, on a separate pool of at most two connections so an
   * inspector never competes with delivery for the subscriber pool, and never logged: nothing was
   * withheld from anybody, so a drop line would report a drop that did not happen.
   */
  async inspectAs(claims: JwtClaims | null, change: WalChange): Promise<DeliveryVerdict> {
    return asDelivery(await this.judge(this.inspectorPool(), claims, change))
  }

  /** One drop-log line for a change withheld from a subscriber (see `drop-log.ts`). */
  logRefusal(claims: JwtClaims | null, change: WalChange, refusal: Refusal): void {
    logDrop(
      {
        schema: change.schema,
        table: change.table,
        event: change.event,
        role: claims ? (claims.role ?? "authenticated") : "none",
        reason: refusal.reason,
      },
      refusal.severity,
      this.logLevel,
    )
  }

  private inspectorPool(): pg.Pool {
    if (this.inspectPool) return this.inspectPool
    const pool = new Pool({ connectionString: this.databaseUrl, max: INSPECT_POOL_MAX })
    pool.on("error", (err) => {
      console.error("[realtime] inspector pool error:", err)
    })
    this.inspectPool = pool
    return pool
  }

  private async judge(pool: pg.Pool, claims: JwtClaims | null, change: WalChange): Promise<Verdict> {
    // Unauthenticated clients can't see anything in secure mode
    if (!claims) return denied("unauthenticated subscriber")

    // Service role bypasses RLS and is the role `supatype_mask` exempts, so tier 1's REST serves it
    // every column too. Tier 2's views are being brought to the same exemption (F63), so this
    // holds for both tiers.
    if (claims.role === "service_role") {
      return { send: await this.wholeForService(change), redacted: NOTHING_REDACTED }
    }

    const rules = await this.rulesFor(change)
    if ("reason" in rules) return rules
    return this.judgeAsSubscriber(pool, claims, withWholeOldRow(change, rules.shape), rules)
  }

  /**
   * service_role's change, with its old row made whole as every other subscriber's is, so a DELETE
   * of a row with NULL columns has the same shape whoever receives it (RT3-1). It costs the cached
   * table shape the other roles already read. If the shape cannot be read the change goes as
   * wal2json decoded it: service_role may see all of it, so nothing is at stake but its shape.
   */
  private async wholeForService(change: WalChange): Promise<WalChange> {
    if (!change.oldRecord) return change
    try {
      return withWholeOldRow(change, await this.tables.shape(change.schema, change.table))
    } catch {
      return change
    }
  }

  /**
   * The table's field rules and shape. Not knowing either means not being able to judge the
   * change safely, so a failure here drops it.
   */
  private async rulesFor(change: WalChange): Promise<TableRules | Refusal> {
    try {
      const [tier, masks, shape] = await Promise.all([
        this.fieldMasks.tier(),
        this.fieldMasks.readMasks(change.schema, change.table),
        this.tables.shape(change.schema, change.table),
      ])
      return { tier, masks, shape }
    } catch (err) {
      if (err instanceof CatalogMismatch) return failed(err.message)
      return failed(`table catalog could not be read (SQLSTATE ${sqlState(err)})`)
    }
  }

  /**
   * Row visibility and field verdicts in one transaction, so a subscriber is judged once per
   * change against one snapshot with one set of claims.
   */
  private async judgeAsSubscriber(
    pool: pg.Pool,
    claims: JwtClaims,
    change: WalChange,
    rules: TableRules,
  ): Promise<Verdict> {
    let client: pg.PoolClient
    try {
      client = await pool.connect()
    } catch (err) {
      return failed(`no database connection (SQLSTATE ${sqlState(err)})`)
    }
    try {
      await this.beginAs(client, claims)
      const verdict = await this.verdictFor(client, change, rules)
      await client.query("COMMIT")
      return verdict
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {})
      // If anything fails (table gone, predicate missing, a value that will not round-trip
      // through jsonb), drop the event. A dropped event is recoverable; a leaked column is
      // not.
      return failed(`visibility check failed (SQLSTATE ${sqlState(err)})`)
    } finally {
      client.release()
    }
  }

  /**
   * Run `run` as `claims`: its role, its `request.jwt.claims`, in one transaction that is always
   * rolled back. This is how a channel rule is judged as the caller, by the same `beginAs` that
   * judges a change.
   *
   * A statement timeout bounds the rule. It is author-written SQL reading the author's tables, run
   * on a join any socket can ask for, so one slow rule must not hold a pool connection for as long
   * as it likes; a timeout is an error, which the guard reads as a refusal.
   */
  async asCaller<T>(claims: JwtClaims, run: (q: Queryable) => Promise<T>): Promise<T> {
    const client = await this.pool.connect()
    try {
      await this.beginAs(client, claims)
      await client.query(`SELECT set_config('statement_timeout', $1, true)`, [CHANNEL_CHECK_TIMEOUT_MS])
      return await run({ query: (sql, params) => client.query(sql, params === undefined ? undefined : [...params]) })
    } finally {
      await client.query("ROLLBACK").catch(() => {})
      client.release()
    }
  }

  /**
   * Run the catalog reads as `authenticated`. Same transaction, role switch and rollback as
   * `asCaller`, so the role never outlives the read and the connection returns to the pool clean,
   * on an error too.
   */
  asCatalog<T>(run: (q: Queryable) => Promise<T>): Promise<T> {
    return this.asCaller({ role: CATALOG_ROLE }, run)
  }

  /** Run `run` on one pooled connection as the service's own role: for questions about the project, not a caller. */
  async asService<T>(run: (q: Queryable) => Promise<T>): Promise<T> {
    const client = await this.pool.connect()
    try {
      return await run({ query: (sql, params) => client.query(sql, params === undefined ? undefined : [...params]) })
    } finally {
      client.release()
    }
  }

  private async beginAs(client: pg.PoolClient, claims: JwtClaims): Promise<void> {
    await client.query("BEGIN")
    await client.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
    await client.query(`SELECT set_config('role', $1, true)`, [claims.role ?? "authenticated"])
  }

  /**
   * One change's verdict inside the subscriber's open transaction: a refusal when the row is not
   * theirs to see, otherwise the change to send with field rules applied and its pre-update old row
   * withheld when that old row was not theirs to see (see {@link hideUnreadableOldRow}).
   */
  private async verdictFor(client: pg.PoolClient, change: WalChange, rules: TableRules): Promise<Verdict> {
    const refusal = await this.visibilityRefusal(client, change, rules)
    if (refusal) return refusal
    const delivered = await this.hideUnreadableOldRow(client, change, rules.shape)
    if (rules.masks.size === 0) return { send: delivered, redacted: NOTHING_REDACTED }
    return this.applyMasks(client, delivered, rules.masks)
  }

  /**
   * An UPDATE's old row carries the values the row held before the change, and they go out in
   * `payload.old`. Row visibility is judged on the new row ({@link visibilityRefusal}), so a row
   * updated INTO a subscriber's visibility would otherwise deliver, as its old values, data the
   * subscriber was never allowed to read. The old row is judged here the same way a DELETE's old
   * row is, and withheld when it does not hold up. Fails closed, as a DELETE does: an old row that
   * cannot be judged is treated as one the subscriber could not see.
   */
  private async hideUnreadableOldRow(
    client: pg.PoolClient,
    change: WalChange,
    shape: TableShape,
  ): Promise<WalChange> {
    const old = change.oldRecord
    if (change.event !== "UPDATE" || !old) return change
    const refusal = await this.oldRowRefusal(client, change, shape, old, "pre-update row was not visible to subscriber")
    return refusal ? { ...change, oldRecord: null } : change
  }

  /** Why the subscriber may not see the row at all, or null when they may. */
  private visibilityRefusal(
    client: pg.PoolClient,
    change: WalChange,
    rules: TableRules,
  ): Promise<Refusal | null> {
    if (change.event === "DELETE") return this.deleteRefusal(client, change, rules.shape)
    if (rules.tier === "views") return this.walRecordRefusal(client, change, rules.shape)
    return this.recordRefusal(client, change, rules.shape)
  }

  /**
   * Row visibility for INSERT and UPDATE under tier 1: re-select the row by its primary key under
   * the subscriber's role, and also judge the row the WAL carried with the generated
   * `can_read_<table>` predicate.
   *
   * The re-read is kept because the stored policies are authoritative and may include hand-written
   * ones no generated function knows about. The predicate is required as well because the current
   * row may differ from the one the event describes: a row written hidden and made visible later
   * must not deliver the values it held when the change was written. Tier 2 cannot re-read the row
   * and uses the predicate alone (see {@link walRecordRefusal}).
   *
   * The key comes from the catalog, every column of it. It used to be guessed as `id` or else
   * the first column, and on a table keyed by anything else the re-select matched any visible
   * row sharing that first column's value, and the stranger's row went out whole.
   */
  private async recordRefusal(
    client: pg.PoolClient,
    change: WalChange,
    shape: TableShape,
  ): Promise<Refusal | null> {
    const record = change.newRecord ?? change.oldRecord
    if (!record) return failed("change carries no row")
    const key = shape.primaryKey
    if (key.length === 0) return failed("table has no primary key")
    if (key.some((column) => !(column in record))) return failed("change lacks a primary key column")

    const where = key.map((column, i) => `${quoteIdentifier(column)} = $${i + 1}`).join(" AND ")
    const result = await client.query(
      `SELECT 1 FROM ${relationOf(change)} WHERE ${where} LIMIT 1`,
      key.map((column) => record[column]),
    )
    if (result.rows.length === 0) return denied("row not visible to subscriber")
    return this.rowPredicateRefusal(client, change, shape, record, "row not visible to subscriber")
  }

  /**
   * Row visibility for INSERT and UPDATE under tier 2: the engine-generated `can_read_<table>`
   * applied to the WAL record, as the subscriber, exactly as a DELETE is judged.
   *
   * Tier 2 gives the API roles nothing on the model tables (they read the `api` views), so the
   * tier-1 re-select fails for every subscriber and every event used to be dropped. Re-reading
   * through the view instead would be racy (the row may have changed since the event) and blind
   * to DELETE. Hand-written policies are not consulted, which matches tier 2's views: they run
   * as their owner, so a hand-written policy does not apply through them either.
   *
   * A column the record lacks (an unchanged TOASTed value) reaches the predicate as NULL.
   */
  private async walRecordRefusal(
    client: pg.PoolClient,
    change: WalChange,
    shape: TableShape,
  ): Promise<Refusal | null> {
    if (!change.newRecord) return failed("change carries no row")
    return this.rowPredicateRefusal(client, change, shape, change.newRecord, "row not visible to subscriber")
  }

  /**
   * DELETE visibility: could the subscriber have seen the row that was deleted?
   *
   * The row is gone, so it cannot be re-selected. It is judged instead by the engine-generated
   * `can_read_<table>(row)` applied to the old tuple from the WAL, as the subscriber. Under
   * `REPLICA IDENTITY FULL` that tuple has already been made whole by {@link withWholeOldRow}.
   * Under any other identity a column it lacks is one the WAL never carried, and a row with a
   * column missing cannot be judged; a table that is all key has every column anyway. Both that
   * and a table with no generated predicate fail closed.
   *
   * This replaced "does the role hold SELECT on the table", which told every subscriber the key
   * of every deleted row.
   */
  private async deleteRefusal(
    client: pg.PoolClient,
    change: WalChange,
    shape: TableShape,
  ): Promise<Refusal | null> {
    const old = change.oldRecord
    if (!old) return failed("delete carries no old row")
    return this.oldRowRefusal(client, change, shape, old, "deleted row was not visible to subscriber")
  }

  /**
   * Whether the WAL's old tuple could have been read by the subscriber, judged by the generated
   * `can_read_<table>` applied to it. The old row is gone (DELETE) or overwritten (UPDATE), so it
   * cannot be re-selected; the predicate is the only way to judge it. Fails closed: a table with no
   * generated predicate, or an old tuple the WAL did not carry whole (not `REPLICA IDENTITY FULL`),
   * cannot be judged and is treated as not visible.
   */
  private async oldRowRefusal(
    client: pg.PoolClient,
    change: WalChange,
    shape: TableShape,
    old: Record<string, unknown>,
    notVisible: string,
  ): Promise<Refusal | null> {
    if (shape.readPredicate && shape.columns.some((column) => !(column in old))) {
      return failed("old row incomplete: the table needs REPLICA IDENTITY FULL")
    }
    return this.rowPredicateRefusal(client, change, shape, old, notVisible)
  }

  /** Judge `record` with the table's generated row predicate; a table without one fails closed. */
  private async rowPredicateRefusal(
    client: pg.PoolClient,
    change: WalChange,
    shape: TableShape,
    record: Record<string, unknown>,
    notVisible: string,
  ): Promise<Refusal | null> {
    if (!shape.readPredicate) return failed(`no ${change.table} read predicate (can_read_${change.table})`)
    const visible = await this.predicateHolds(client, change, shape.readPredicate, record)
    return visible ? null : denied(notVisible)
  }

  private async predicateHolds(
    client: pg.PoolClient,
    change: WalChange,
    predicate: PredicateRef,
    record: Record<string, unknown>,
  ): Promise<boolean> {
    const result = await client.query<{ visible: unknown }>(
      `SELECT ${quotePredicateRef(predicate)}(r) AS visible ` +
        `FROM jsonb_populate_record(null::${relationOf(change)}, $1::jsonb) AS r`,
      [JSON.stringify(record)],
    )
    return result.rows[0]?.visible === true
  }

  /**
   * Judge each restricted column against the WAL record itself, cast to the table's
   * composite type.
   *
   * Not by re-reading the row: the current row may already differ from the one the event
   * describes, and for a DELETE there is no row left to read. Building the composite from
   * the record makes the answer race-free and uniform across INSERT, UPDATE and DELETE.
   *
   * `old` and `new` are judged separately. An UPDATE that changes ownership flips the
   * verdict between them, and the old value is exactly the one worth protecting.
   */
  private async applyMasks(
    client: pg.PoolClient,
    change: WalChange,
    masks: ReadMasks,
  ): Promise<Sendable> {
    const columns = [...masks.keys()]
    const sides = sidesOf(change)
    if (sides.length === 0) return { send: change, redacted: NOTHING_REDACTED }

    // Columns whose label could not be parsed are masked without asking.
    const askable = askableColumns(columns, masks)
    const verdicts = askable.length > 0
      ? await this.readVerdicts(client, change, sides, askable)
      : new Map<string, Map<string, boolean | null>>()

    const masked = {
      new: maskRecordWithReport(change.newRecord, columns, verdicts.get("new") ?? new Map<string, boolean | null>()),
      old: maskRecordWithReport(change.oldRecord, columns, verdicts.get("old") ?? new Map<string, boolean | null>()),
    }
    return {
      send: { ...change, newRecord: masked.new.record, oldRecord: masked.old.record },
      redacted: { old: masked.old.redacted, new: masked.new.redacted },
    }
  }

  /** One query answering every restricted column for every side of the change. */
  private async readVerdicts(
    client: pg.PoolClient,
    change: WalChange,
    sides: Side[],
    askable: ReadonlyArray<readonly [string, PredicateRef]>,
  ): Promise<Map<string, Map<string, boolean | null>>> {
    const from = sides.map(
      (side, index) =>
        `jsonb_populate_record(null::${relationOf(change)}, $${index + 1}::jsonb) AS ${side.alias}`,
    )
    const terms = askable.flatMap(([, ref], columnIndex) => {
      const predicate = quotePredicateRef(ref)
      return sides.map((side) => `${predicate}(${side.alias}) AS ${side.alias}_${columnIndex}`)
    })

    const result = await client.query<Record<string, unknown>>(
      `SELECT ${terms.join(", ")} FROM ${from.join(", ")}`,
      sides.map((side) => JSON.stringify(side.record)),
    )
    const row = result.rows[0] ?? {}

    const verdicts = new Map<string, Map<string, boolean | null>>()
    for (const side of sides) {
      const perColumn = new Map<string, boolean | null>()
      askable.forEach(([column], columnIndex) => {
        perColumn.set(column, row[`${side.alias}_${columnIndex}`] === true ? true : null)
      })
      verdicts.set(side.key, perColumn)
    }
    return verdicts
  }

  async shutdown(): Promise<void> {
    await Promise.all([this.pool.end(), this.inspectPool?.end()])
  }
}

function asDelivery(verdict: Verdict): DeliveryVerdict {
  return "send" in verdict ? verdict : { refused: verdict }
}

/**
 * The change with its old row made whole when the table's replica identity says the WAL carried it.
 *
 * Under `REPLICA IDENTITY FULL` the WAL carries every column of the old row, but wal2json format 1
 * left a NULL column out of the old keys instead of sending it as null. So under FULL an absent
 * column is NULL, and the old row is rebuilt with every catalog column. Reading absence as "the WAL
 * carries only the key" withheld the DELETE of every row with a NULL column (TEST-1-N2). The slot is
 * read in format 2 now, which sends the null, and this still holds for a change fed in some other
 * way (`dispatchChange` is public). Under any other identity the record is left as it is, and
 * {@link RlsFilter} judges what it lacks.
 */
function withWholeOldRow(change: WalChange, shape: TableShape): WalChange {
  const old = change.oldRecord
  if (!old || !shape.replicaIdentityFull) return change
  const oldRecord = Object.fromEntries(shape.columns.map((column) => [column, old[column] ?? null]))
  return { ...change, oldRecord }
}

interface Side {
  key: "new" | "old"
  alias: string
  record: Record<string, unknown>
}

/** The restricted columns whose predicate is known, each with it, in the order given. */
function askableColumns(columns: string[], masks: ReadMasks): Array<[string, PredicateRef]> {
  return columns.flatMap((column): Array<[string, PredicateRef]> => {
    const predicate = masks.get(column)
    return predicate == null ? [] : [[column, predicate]]
  })
}

function sidesOf(change: WalChange): Side[] {
  const sides: Side[] = []
  if (change.newRecord) sides.push({ key: "new", alias: "n", record: change.newRecord })
  if (change.oldRecord) sides.push({ key: "old", alias: "o", record: change.oldRecord })
  return sides
}
