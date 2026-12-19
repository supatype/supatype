/**
 * `@supatype/server`: the Supatype query builder over a direct Postgres connection, for server code,
 * hooks and functions.
 *
 * ```typescript
 * import { createDatabaseClient } from "@supatype/server"
 * import "./supatype/generated/client"
 *
 * const db = createDatabaseClient({ connectionString: ctx.dbUrl, url: ctx.url, anonKey: ctx.anonKey })
 *
 * // Several writes, all or none, as the signed-in user, under the same row rules as the API.
 * await db.asUser(accessToken).transaction(async (tx) => {
 *   const { data: order } = await tx.from("orders").insert({ total: 30 }).select().single()
 *   await tx.from("order_lines").insert([{ order_id: order.id, sku: "a" }, { order_id: order.id, sku: "b" }])
 * })
 * ```
 *
 * The same `from()` builder as `@supatype/client`, with the same `{ data, error }` results. Importing
 * the generated `client.ts` types it, as it types `createClient`. What comes back is what the API
 * returns, value for value, because Postgres builds the JSON here as it does behind the API.
 */
import pg from "pg"
import type { AnyDatabase, AugmentedDatabase, QueryResult, SupatypeError } from "@supatype/client"
import { isJsonObject } from "@supatype/client/internal"
import { ServerTable } from "./builders.js"
import { TransactionRollbackError } from "./errors.js"
import { readSchemaFacts, SCHEMA_FACTS_SQL, type SchemaFacts } from "./relations.js"
import { runTransaction, type Connection, type Executor, type Identity, type IsolationLevel, type Pooled, type RunOptions, type Session } from "./session.js"
import { verifyUserToken, type AuthEndpoint } from "./verify-token.js"

export {
  InvalidUserTokenError,
  TransactionFailedError,
  TransactionRollbackError,
  TransactionTimeoutError,
} from "./errors.js"
export { ServerMutation, ServerQuery, ServerTable, type ServerSelectOptions } from "./builders.js"
export type { IsolationLevel } from "./session.js"
export { forgetPublishedKeys } from "./verify-token.js"

/** Prisma's defaults: a transaction gets 5 seconds, and waits at most 2 for a connection. */
const DEFAULT_TIMEOUT_MS = 5000
const DEFAULT_MAX_WAIT_MS = 2000

export interface DatabaseClientOptions {
  /** A Postgres connection URL. In a function, `ctx.dbUrl`. Give this or `pool`. */
  connectionString?: string | undefined
  /** A pool of your own, for its settings. It is not ended by `end()`. */
  pool?: pg.Pool | undefined
  /** The project's API address, which `asUser` asks to vouch for a token. In a function, `ctx.url`. */
  url?: string | undefined
  /** The project's anon key, sent with that question. In a function, `ctx.anonKey`. */
  anonKey?: string | undefined
  /** The schema tables are read from. Default `public`, as the API. */
  schema?: string | undefined
  /** How long a transaction may run, whole callback included. Default 5000 ms. */
  timeoutMs?: number | undefined
  /** How long a transaction waits for a free connection. Default 2000 ms. */
  maxWaitMs?: number | undefined
  /** The `fetch` `asUser` asks the API with. Default the global one. */
  fetch?: typeof fetch | undefined
}

export interface TransactionOptions {
  timeoutMs?: number | undefined
  maxWaitMs?: number | undefined
  isolationLevel?: IsolationLevel | undefined
}

type Tables<TDatabase extends AnyDatabase> = TDatabase["public"]["Tables"]

/** What can be asked inside a transaction. */
export interface Transaction<TDatabase extends AnyDatabase> {
  from<TTable extends keyof Tables<TDatabase> & string>(table: TTable): ServerTable<Tables<TDatabase>[TTable], Tables<TDatabase>, TTable>
  /** A savepoint: rolled back alone when `fn` throws or a statement in it fails, and the outer transaction goes on. */
  transaction<T>(fn: (tx: Transaction<TDatabase>) => PromiseLike<T>): Promise<T>
  /** Undo everything and end the transaction, which rejects with `TransactionRollbackError`. */
  rollback(): never
  /**
   * SQL the builder cannot express, in the same transaction and as the same role. Rows come back as
   * the driver parses them, and `TRow` is your own claim about them: nothing checks it.
   */
  sql<TRow extends Record<string, unknown> = Record<string, unknown>>(text: string, values?: readonly unknown[]): Promise<QueryResult<TRow[]>>
}

export interface UserScope<TDatabase extends AnyDatabase> {
  /** `fn` in one transaction as the user, under their row rules. The token is checked before any SQL runs. */
  transaction<T>(fn: (tx: Transaction<TDatabase>) => PromiseLike<T>, options?: TransactionOptions): Promise<T>
}

export interface DatabaseClient<TDatabase extends AnyDatabase> {
  /** One query, in a transaction of its own, as the connection's own role. */
  from<TTable extends keyof Tables<TDatabase> & string>(table: TTable): ServerTable<Tables<TDatabase>[TTable], Tables<TDatabase>, TTable>
  /** `fn` in one transaction, as the connection's own role: committed when it resolves, rolled back when it throws or a statement fails. */
  transaction<T>(fn: (tx: Transaction<TDatabase>) => PromiseLike<T>, options?: TransactionOptions): Promise<T>
  /** Queries as the user `accessToken` belongs to, under the same row rules the API applies to them. */
  asUser(accessToken: string): UserScope<TDatabase>
  /** Read the schema's foreign keys again, after a push changed them. */
  reloadSchema(): void
  /** Close the pool this client made. */
  end(): Promise<void>
}

function isCallerRow<TRow>(value: unknown): value is TRow {
  return isJsonObject(value)
}

/** `rollback()` throws this, and the transaction turns it into a {@link TransactionRollbackError}. */
class RollbackSignal extends Error {}

function transactionOn<TDatabase extends AnyDatabase>(session: Session): Transaction<TDatabase> {
  const inSession: Executor = { use: <T>(work: (connection: Connection) => Promise<T>) => work(session) }
  const tx: Transaction<TDatabase> = {
    from: (table) => new ServerTable(inSession, table),
    transaction: (fn) => session.nested(async () => fn(tx)),
    rollback: () => {
      throw new RollbackSignal()
    },
    sql: async <TRow extends Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<QueryResult<TRow[]>> => {
      const result = await session.statement({ text, values })
      if (!result.ok) return { data: null, error: result.error, count: null }
      const rows = result.rows.filter(isCallerRow<TRow>)
      return { data: rows, error: null, count: rows.length }
    },
  }
  return tx
}

/** A transaction's limits once the client's defaults have filled in what the call left out. */
type Settings = Pick<RunOptions, "timeoutMs" | "maxWaitMs" | "isolationLevel">

/** Runs `fn` in a transaction, turning `tx.rollback()` into its error. */
async function inTransaction<T, TDatabase extends AnyDatabase>(
  pooled: Pooled,
  identity: Identity,
  settings: Settings,
  fn: (tx: Transaction<TDatabase>) => PromiseLike<T>,
): Promise<T> {
  const options: RunOptions = { identity, ...settings, onFailure: "throw" }
  try {
    return await runTransaction(pooled, options, async (session) => fn(transactionOn<TDatabase>(session)))
  } catch (thrown) {
    throw thrown instanceof RollbackSignal ? new TransactionRollbackError() : thrown
  }
}

function poolFrom(options: DatabaseClientOptions): { pool: pg.Pool; owned: boolean } {
  if (options.pool !== undefined) return { pool: options.pool, owned: false }
  if (options.connectionString === undefined || options.connectionString === "") {
    throw new Error("createDatabaseClient needs a connectionString or a pool. In a function, pass ctx.dbUrl, which the operator sets as SUPATYPE_FUNCTIONS_DB_URL.")
  }
  return { pool: new pg.Pool({ connectionString: options.connectionString }), owned: true }
}

function endpointFrom(options: DatabaseClientOptions): AuthEndpoint {
  if (options.url === undefined || options.anonKey === undefined) {
    throw new Error("asUser needs the project's url and anonKey, to ask the project whether a token is a signed-in user's. In a function, pass ctx.url and ctx.anonKey.")
  }
  return { url: options.url.replace(/\/+$/, ""), anonKey: options.anonKey, fetch: options.fetch ?? fetch }
}

/** The server client. One per process: it holds a connection pool. */
export function createDatabaseClient<TDatabase extends AnyDatabase = AugmentedDatabase>(options: DatabaseClientOptions): DatabaseClient<TDatabase> {
  const { pool, owned } = poolFrom(options)
  const schema = options.schema ?? "public"
  let facts: Promise<SchemaFacts> | null = null
  const pooled: Pooled = {
    pool,
    schema,
    facts: (query) => {
      facts ??= query(SCHEMA_FACTS_SQL, [schema]).then((rows) => {
        const text = rows[0]?.["facts"]
        return readSchemaFacts(typeof text === "string" ? text : "{}")
      })
      facts.catch(() => {
        facts = null
      })
      return facts
    },
  }
  const defaults = { timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS, maxWaitMs: options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS }
  const settings = (given: TransactionOptions | undefined): Settings => ({
    timeoutMs: given?.timeoutMs ?? defaults.timeoutMs,
    maxWaitMs: given?.maxWaitMs ?? defaults.maxWaitMs,
    isolationLevel: given?.isolationLevel,
  })
  const service: Identity = { kind: "service" }
  const standalone: Executor = {
    use: (work) => runTransaction(pooled, { identity: service, ...defaults, isolationLevel: undefined, onFailure: "return" }, work),
  }
  return {
    from: (table) => new ServerTable(standalone, table),
    transaction: (fn, given) => inTransaction(pooled, service, settings(given), fn),
    asUser: (accessToken) => ({
      transaction: async (fn, given) => {
        const claims = await verifyUserToken(endpointFrom(options), accessToken)
        return inTransaction(pooled, { kind: "user", claims }, settings(given), fn)
      },
    }),
    reloadSchema: () => {
      facts = null
    },
    end: () => (owned ? pool.end() : Promise.resolve()),
  }
}

export type { SupatypeError }
