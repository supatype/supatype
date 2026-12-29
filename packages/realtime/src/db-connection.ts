/**
 * Connection settings that let the service notice a database whose machine has died.
 *
 * Such a machine closes nothing. With node-postgres's defaults, and with keepalive alone, a
 * connection with a query on the wire is retried by Linux for about 15 minutes, and Node cannot set
 * TCP_USER_TIMEOUT to shorten that. So the client gives up on a short query itself, and the slot
 * poll, which may rightly take long, asks after its backend instead (`replication-liveness.ts`).
 *
 * `packages/storage/src/db-connection.ts` holds the same settings for the same reason.
 */
import pg from "pg"

/** How long opening a connection, TCP and login, may take. */
const CONNECT_TIMEOUT_MS = 5_000

/**
 * A pooled client that limits its own connect. The limit is set here and not on the pool, whose
 * `connectionTimeoutMillis` also limits the wait for a free connection: a busy pool is not a dead
 * database, and a queued query waits for as long as it did before.
 */
export class ConnectLimitedClient extends pg.Client {
  constructor(config?: pg.ClientConfig) {
    // pg-pool hides the password and the TLS options from a spread, so they are carried by name.
    super({
      ...config,
      ...(config?.password !== undefined && { password: config.password }),
      ...(config?.ssl !== undefined && { ssl: config.ssl }),
      connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    })
  }
}

const KEEPALIVE_SETTINGS = { keepAlive: true, keepAliveInitialDelayMillis: 5_000 } as const

/** For every connection that is not pooled. */
export const CONNECTION_SETTINGS = { ...KEEPALIVE_SETTINGS, connectionTimeoutMillis: CONNECT_TIMEOUT_MS } as const

/** How long a short query may go unanswered before the client gives up on its connection. */
export const QUERY_TIMEOUT_MS = 10_000

/** For connections that only ever run short queries. */
export const SHORT_QUERY_SETTINGS = { ...CONNECTION_SETTINGS, query_timeout: QUERY_TIMEOUT_MS } as const

/** True for the error node-postgres gives a query it stopped waiting for. */
export function isQueryTimeout(err: unknown): boolean {
  return err instanceof Error && err.message === "Query read timeout"
}

/**
 * A pool of short-query connections whose failures never take the process with them.
 *
 * The pool reports an idle connection's error itself, but listens to none while one is checked out,
 * and an `error` event nobody listens to ends the process. Such an error also fails the query that
 * next uses the connection, which is where it is handled.
 */
export function createPool(label: string, config: pg.PoolConfig): pg.Pool {
  // Not SHORT_QUERY_SETTINGS: see ConnectLimitedClient for why a pool takes no connect timeout.
  const settings = { ...KEEPALIVE_SETTINGS, query_timeout: QUERY_TIMEOUT_MS, ...config, Client: ConnectLimitedClient }
  const pool = new pg.Pool(settings)
  pool.on("error", (err) => {
    console.error(`[realtime] ${label} pool error:`, err)
  })
  pool.on("connect", (client) => {
    client.on("error", () => {})
  })
  return pool
}

/**
 * End a transaction that is not being kept, and say what to release its connection with: an error,
 * which destroys it, when it cannot be handed on.
 *
 * A query the client gave up on still occupies its connection, so a ROLLBACK would only queue behind
 * it and be given up on in turn.
 */
export async function rollback(client: pg.PoolClient, failure?: unknown): Promise<Error | undefined> {
  if (failure instanceof Error && isQueryTimeout(failure)) return failure
  return client.query("ROLLBACK").then(
    () => undefined,
    (err: Error) => err,
  )
}

/** Drop a connection without asking its server, which may never answer. */
export function destroyConnection(client: pg.Client): void {
  client.connection.stream.destroy()
}

/** End a connection, dropping it if the server has not closed it within `ms`. */
export async function endOrDestroy(client: pg.Client, ms = CONNECTION_SETTINGS.connectionTimeoutMillis): Promise<void> {
  const timer = setTimeout(() => destroyConnection(client), ms)
  try {
    await client.end()
  } finally {
    clearTimeout(timer)
  }
}
