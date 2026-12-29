/**
 * Connection settings that let the service notice a database whose machine has died.
 *
 * Such a machine closes nothing. With node-postgres's defaults, and with keepalive alone, a
 * connection with a query on the wire is retried by Linux for about 15 minutes, and Node cannot set
 * TCP_USER_TIMEOUT to shorten that. So the client gives up on a query itself.
 *
 * `packages/realtime/src/db-connection.ts` holds the same settings for the same reason.
 */

import pg, { type PoolClient, type QueryConfig } from "pg"

/** How long a query may go unanswered before the client gives up on its connection. */
export const QUERY_TIMEOUT_MS = 10_000

/** For a query that reads or writes a whole bucket, or every object, and can rightly take longer. */
export const BULK_QUERY_TIMEOUT_MS = 60_000

/** For emptying a bucket and for the schema bootstrap, which can rightly take minutes. */
export const MAINTENANCE_QUERY_TIMEOUT_MS = 10 * 60_000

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

export const POOL_SETTINGS = {
  Client: ConnectLimitedClient,
  keepAlive: true,
  keepAliveInitialDelayMillis: 5_000,
  query_timeout: QUERY_TIMEOUT_MS,
} as const

/** True for the error node-postgres gives a query it stopped waiting for. */
export function isQueryTimeout(err: unknown): boolean {
  return err instanceof Error && err.message === "Query read timeout"
}

/** A query with its own limit, in place of the pool's. */
export function timed(text: string, values: unknown[], timeoutMs: number): QueryConfig & { query_timeout: number } {
  return { text, values, query_timeout: timeoutMs }
}

/**
 * End a transaction that is not being kept, and say what to release its connection with: an error,
 * which destroys it, when it cannot be handed on.
 *
 * A query the client gave up on still occupies its connection, so a ROLLBACK would only queue behind
 * it and be given up on in turn.
 */
export async function rollback(client: PoolClient, failure: unknown): Promise<Error | undefined> {
  if (failure instanceof Error && isQueryTimeout(failure)) return failure
  return client.query("ROLLBACK").then(
    () => undefined,
    (err: Error) => err,
  )
}
