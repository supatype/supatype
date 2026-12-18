/**
 * One transaction on one pooled connection, and the rules that keep it all-or-nothing.
 *
 * - Every statement of the transaction runs on the same connection, between one `BEGIN` and one
 *   `COMMIT` or `ROLLBACK`.
 * - A statement that fails fails the transaction. Postgres refuses anything after it but a rollback,
 *   so later statements answer an error without being sent, and the transaction rolls back however
 *   the callback ends. A nested `tx.transaction()` is a savepoint: its failure rolls back only what it
 *   wrote, and the outer transaction carries on.
 * - Everything a caller's identity sets is local to the transaction (`set_config(..., true)`), so the
 *   connection goes back to the pool exactly as it came.
 */
import pg from "pg"
import type { SupatypeError } from "@supatype/client"
import { errorFrom, isDriverError, TransactionFailedError, TransactionTimeoutError } from "./errors.js"
import type { SchemaFacts } from "./relations.js"
import { RenderError, type Statement } from "./sql.js"
import type { VerifiedClaims } from "./verify-token.js"

export type IsolationLevel = "read committed" | "repeatable read" | "serializable"

/** What a statement came to: its rows, or the error its result reports. */
export type StatementResult =
  | { readonly ok: true; readonly rows: readonly Record<string, unknown>[] }
  | { readonly ok: false; readonly error: SupatypeError }

/** What a query builder needs of wherever it runs. */
export interface Connection {
  readonly schema: string
  facts(): Promise<SchemaFacts>
  statement(statement: Statement): Promise<StatementResult>
  /** Runs `work` in a savepoint, undoing what it wrote when it answers `undo: true`, and keeping it otherwise. */
  undoable<T>(work: () => Promise<{ readonly value: T; readonly undo: boolean }>): Promise<T>
}

/** Where a query builder sends its work: a transaction already open, or one opened for the query alone. */
export interface Executor {
  use<T>(work: (connection: Connection) => Promise<T>): Promise<T>
}

/** Who the transaction runs as: the connection's own role, or a signed-in user. */
export type Identity = { readonly kind: "service" } | { readonly kind: "user"; readonly claims: VerifiedClaims }

export interface RunOptions {
  readonly identity: Identity
  readonly timeoutMs: number
  readonly maxWaitMs: number
  readonly isolationLevel: IsolationLevel | undefined
  /** `throw`: a failed statement rejects with {@link TransactionFailedError}. `return`: the work's own result already reports it. */
  readonly onFailure: "throw" | "return"
}

export class Session implements Connection {
  /** The first statement error, after which nothing more is sent. */
  failure: SupatypeError | null = null
  closed = false
  private savepoints = 0

  constructor(
    private readonly client: pg.PoolClient,
    readonly schema: string,
    private readonly loadFacts: (query: FactsQuery) => Promise<SchemaFacts>,
  ) {}

  /** Read on this transaction's own connection: the pool may have no other to give. */
  facts(): Promise<SchemaFacts> {
    return this.loadFacts((text, values) => this.client.query<Record<string, unknown>>(text, [...values]).then((res) => res.rows))
  }

  async statement(statement: Statement): Promise<StatementResult> {
    const refused = this.refusal()
    if (refused !== null) return { ok: false, error: refused }
    try {
      const res = await this.client.query<Record<string, unknown>>(statement.text, [...statement.values])
      return { ok: true, rows: res.rows }
    } catch (thrown) {
      const error = errorFrom(thrown)
      this.failure ??= error
      return { ok: false, error }
    }
  }

  /** Why nothing more can be sent, or null while the transaction is open and has not failed. */
  private refusal(): SupatypeError | null {
    if (this.closed) return errorFrom(new RenderError("this transaction has ended: run queries inside its callback", "transaction_closed", 500))
    if (this.failure === null) return null
    return errorFrom(new RenderError(`not sent: an earlier statement in this transaction failed (${this.failure.message})`, "25P02", 500))
  }

  /** A statement of the transaction's own bookkeeping, sent even after a failure. */
  private async control(text: string): Promise<void> {
    await this.client.query(text)
  }

  /** A fresh savepoint, named for this transaction alone. */
  private async savepoint(): Promise<string> {
    const name = `supatype_sp_${++this.savepoints}`
    await this.control(`SAVEPOINT ${name}`)
    return name
  }

  async undoable<T>(work: () => Promise<{ readonly value: T; readonly undo: boolean }>): Promise<T> {
    // Nothing can be sent after a failure, so there is nothing to undo, and a savepoint would be refused.
    if (this.refusal() !== null) return (await work()).value
    const name = await this.savepoint()
    const { value, undo } = await work()
    // A statement in `work` failed: the transaction is failed as a whole, and Postgres accepts no savepoint command but a rollback.
    if (this.failure !== null) return value
    await this.control(undo ? `ROLLBACK TO SAVEPOINT ${name}` : `RELEASE SAVEPOINT ${name}`)
    return value
  }

  /** `fn` in a savepoint: rolled back alone when it throws or a statement in it failed. */
  async nested<T>(fn: () => Promise<T>): Promise<T> {
    const name = await this.savepoint()
    try {
      const value = await fn()
      if (this.failure !== null) throw new TransactionFailedError(this.failure)
      await this.control(`RELEASE SAVEPOINT ${name}`)
      return value
    } catch (thrown) {
      await this.control(`ROLLBACK TO SAVEPOINT ${name}`)
      this.failure = null
      throw thrown
    }
  }
}

const ISOLATION: Readonly<Record<IsolationLevel, string>> = {
  "read committed": "READ COMMITTED",
  "repeatable read": "REPEATABLE READ",
  serializable: "SERIALIZABLE",
}

/** A pooled connection within `maxWaitMs`, or a refusal naming the wait. */
async function connect(pool: pg.Pool, maxWaitMs: number): Promise<pg.PoolClient> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const pending = pool.connect()
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      pending.then((client) => client.release(), () => undefined)
      reject(errorFrom(new RenderError(`no database connection was free within ${maxWaitMs} ms`, "transaction_max_wait", 503)))
    }, maxWaitMs)
  })
  try {
    return await Promise.race([pending, late])
  } finally {
    clearTimeout(timer)
  }
}

/** Opens the transaction and puts on its identity, all of it local to the transaction. */
async function begin(client: pg.PoolClient, options: RunOptions): Promise<void> {
  const isolation = options.isolationLevel === undefined ? "" : ` ISOLATION LEVEL ${ISOLATION[options.isolationLevel]}`
  // A backstop for a process that dies mid-statement. A second past the timeout, so the client's own
  // timer, which also rolls back, is always what a caller sees. An integer, so safe to inline.
  const statementTimeout = Math.floor(options.timeoutMs) + 1000
  await client.query(`BEGIN${isolation}; SET LOCAL statement_timeout = ${statementTimeout}`)
  const identity = options.identity
  if (identity.kind === "service") return
  await client.query(
    `SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true),
            set_config('role', 'authenticated', true)`,
    [JSON.stringify(identity.claims), identity.claims.sub],
  )
}

/** `run` within `timeoutMs`; past it, the running statement is cancelled and the wait rejects. */
async function withinTimeout<T>(run: Promise<T>, timeoutMs: number, onTimeout: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout()
      reject(new TransactionTimeoutError(timeoutMs))
    }, timeoutMs)
  })
  try {
    return await Promise.race([run, expired])
  } finally {
    clearTimeout(timer)
  }
}

/** How the schema's facts are read: on whichever connection is asking. */
export type FactsQuery = (text: string, values: readonly unknown[]) => Promise<readonly Record<string, unknown>[]>

export interface Pooled {
  readonly pool: pg.Pool
  readonly schema: string
  facts(query: FactsQuery): Promise<SchemaFacts>
}

/**
 * Runs `fn` in one transaction. Commits when it resolves with nothing failed; otherwise rolls back
 * and rejects with what went wrong. The connection is released either way, and destroyed rather
 * than reused if even the rollback could not be sent.
 */
export async function runTransaction<T>(db: Pooled, options: RunOptions, fn: (session: Session) => Promise<T>): Promise<T> {
  const client = await connect(db.pool, options.maxWaitMs)
  const session = new Session(client, db.schema, (query) => db.facts(query))
  let broken = false
  try {
    await begin(client, options)
    const cancel = (): void => {
      session.closed = true
      cancelBackend(db.pool, backendPid(client)).catch(() => undefined)
    }
    const value = await withinTimeout(fn(session), options.timeoutMs, cancel)
    if (session.failure !== null && options.onFailure === "throw") throw new TransactionFailedError(session.failure)
    await client.query(session.failure === null ? "COMMIT" : "ROLLBACK")
    return value
  } catch (thrown) {
    await client.query("ROLLBACK").catch(() => {
      broken = true
    })
    throw thrown instanceof Error && !(thrown instanceof TransactionFailedError) ? errorOrSelf(thrown) : thrown
  } finally {
    session.closed = true
    client.release(broken)
  }
}

/**
 * Cancels the statement running on backend `pid`, from a connection of its own: the pool may have no
 * other free, and waiting for one would wait on the very statement being cancelled.
 */
async function cancelBackend(pool: pg.Pool, pid: number): Promise<void> {
  const client = new pg.Client(pool.options)
  await client.connect()
  try {
    await client.query("SELECT pg_cancel_backend($1)", [pid])
  } finally {
    await client.end()
  }
}

/** A driver error from `BEGIN` or `COMMIT` as a `SupatypeError`, and anything the caller threw as it was. */
function errorOrSelf(thrown: Error): Error {
  return isDriverError(thrown) ? errorFrom(thrown) : thrown
}

/** The backend process the driver connected to, which it learns when the connection opens. */
function backendPid(client: pg.PoolClient): number {
  return "processID" in client && typeof client.processID === "number" ? client.processID : 0
}
