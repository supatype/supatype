/**
 * Whether a connection that is waiting on the database is still waiting on anything.
 *
 * A slot read has no time limit, since decoding a large backlog takes as long as it takes, so a
 * client waiting on a dead database cannot be told from one waiting on a busy one by the clock. The
 * database can tell them apart: asked over a new connection, it says whether the backend is there.
 */
import pg from "pg"
import { destroyConnection, QUERY_TIMEOUT_MS, SHORT_QUERY_SETTINGS } from "./db-connection.js"

/** How long work may be outstanding before the database is asked after it, and between asks. */
export const PROBE_AFTER_MS = 10_000

/** One backend: a pid is reused, and is only the same session with the same start time. */
export interface BackendId {
  pid: number
  startedAt: string
}

const OWN_BACKEND_QUERY =
  "SELECT pid, extract(epoch FROM backend_start)::text AS started FROM pg_stat_activity WHERE pid = pg_backend_pid()"

const BACKEND_PRESENT_QUERY =
  "SELECT EXISTS (SELECT 1 FROM pg_stat_activity " +
  "WHERE pid = $1 AND extract(epoch FROM backend_start)::text = $2) AS present"

/** The backend `client` is connected to, or null when the database does not say. */
export async function readBackendId(client: pg.Client): Promise<BackendId | null> {
  // The slot's client has no time limit of its own, and this is a short question.
  const timer = setTimeout(() => destroyConnection(client), QUERY_TIMEOUT_MS)
  try {
    const result = await client.query<{ pid: number; started: string }>(OWN_BACKEND_QUERY)
    const row = result.rows[0]
    return row === undefined ? null : { pid: row.pid, startedAt: row.started }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * True when the database that answers at `databaseUrl` has no such backend: it has ended, or that
 * database is not the server it was on. False when it is there, and when nothing answers.
 */
export async function backendIsGone(databaseUrl: string, backend: BackendId): Promise<boolean> {
  const probe = new pg.Client({ connectionString: databaseUrl, ...SHORT_QUERY_SETTINGS })
  probe.on("error", () => {})
  try {
    await probe.connect()
    const result = await probe.query<{ present: boolean }>(BACKEND_PRESENT_QUERY, [backend.pid, backend.startedAt])
    return result.rows[0]?.present === false
  } catch (err) {
    console.error("[realtime] could not ask after the replication backend:", err)
    return false
  } finally {
    void probe.end().catch(() => {})
  }
}

export interface BackendWatch {
  databaseUrl: string
  backend: BackendId
  afterMs: number
  onGone: () => void
}

/** Ask after the backend every `afterMs` until the returned function is called. */
export function watchBackend({ databaseUrl, backend, afterMs, onGone }: BackendWatch): () => void {
  let done = false
  let timer: ReturnType<typeof setTimeout>
  const ask = async (): Promise<void> => {
    const gone = await backendIsGone(databaseUrl, backend)
    if (done) return
    if (gone) onGone()
    else timer = setTimeout(() => void ask(), afterMs)
  }
  timer = setTimeout(() => void ask(), afterMs)
  return () => {
    done = true
    clearTimeout(timer)
  }
}
