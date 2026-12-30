import { afterAll, beforeAll, describe, expect, it } from "vitest"
import pg from "pg"
import { RlsFilter } from "../src/rls.js"
import { SessionCheck } from "../src/session-check.js"

/**
 * The SQL behind the session check against a real Postgres: what realtime's login may ask, what it
 * is told, and that a lock does not leave its question waiting.
 *
 * Runs in a database of its own, so `auth` is this file's to lay out. The function is the shape of
 * the auth server's `auth.live_sessions` migration. Needs `DATABASE_URL` for a superuser.
 */
const databaseUrl = process.env["DATABASE_URL"]

const LIVE = "11111111-1111-4111-8111-111111111111"
const EXPIRED = "22222222-2222-4222-8222-222222222222"
const DATABASE = `rt_sessions_${process.pid}`
const LOGIN = `rt_sessions_login_${process.pid}`

const SETUP = `
  CREATE SCHEMA auth;
  CREATE TABLE auth.sessions (id uuid PRIMARY KEY, not_after timestamptz);
  INSERT INTO auth.sessions VALUES ('${LIVE}', NULL), ('${EXPIRED}', now() - interval '1 minute');
  CREATE FUNCTION auth.live_sessions(ids uuid[]) RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
      SELECT s.id FROM auth.sessions s
       WHERE s.id = ANY($1) AND (s.not_after IS NULL OR s.not_after > now())
    $$;
  REVOKE ALL ON FUNCTION auth.live_sessions(uuid[]) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION auth.live_sessions(uuid[]) TO ${LOGIN};
`

function urlFor(database: string, user?: string): string {
  const url = new URL(databaseUrl ?? "postgresql://localhost")
  url.pathname = `/${database}`
  if (user !== undefined) {
    url.username = user
    url.password = "pw"
  }
  return url.toString()
}

describe.skipIf(!databaseUrl)("auth.live_sessions asked by a login of realtime's kind", () => {
  let server: pg.Client
  let admin: pg.Client
  let filter: RlsFilter

  beforeAll(async () => {
    server = new pg.Client({ connectionString: databaseUrl })
    await server.connect()
    await server.query(`CREATE ROLE ${LOGIN} LOGIN PASSWORD 'pw'`)
    await server.query(`CREATE DATABASE ${DATABASE}`)
    admin = new pg.Client({ connectionString: urlFor(DATABASE) })
    await admin.connect()
    await admin.query(SETUP)
    filter = new RlsFilter(urlFor(DATABASE, LOGIN), "info")
  })

  afterAll(async () => {
    await filter.shutdown()
    await admin.end()
    await server.query(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`)
    await server.query(`DROP ROLE IF EXISTS ${LOGIN}`)
    await server.end()
  })

  it("cannot ask without USAGE on the schema", async () => {
    await expect(filter.canAskSessions()).resolves.toBe(false)
    await expect(filter.liveSessions([LIVE])).rejects.toMatchObject({ code: "42501" })
  })

  it("is told which sessions are live once it has USAGE, and still reads no table", async () => {
    await admin.query(`GRANT USAGE ON SCHEMA auth TO ${LOGIN}`)

    await expect(filter.canAskSessions()).resolves.toBe(true)
    await expect(filter.liveSessions([LIVE, EXPIRED])).resolves.toEqual(new Set([LIVE]))
    const direct = new pg.Client({ connectionString: urlFor(DATABASE, LOGIN) })
    await direct.connect()
    await expect(direct.query("SELECT 1 FROM auth.sessions")).rejects.toMatchObject({ code: "42501" })
    await direct.end()
  })

  it("has the database give up on a locked table, leaving nothing waiting", async () => {
    await admin.query("BEGIN")
    await admin.query("LOCK TABLE auth.sessions IN ACCESS EXCLUSIVE MODE")
    try {
      await expect(filter.liveSessions([LIVE])).rejects.toMatchObject({ code: "57014" })
      const waiting = await server.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'",
        [DATABASE],
      )
      expect(waiting.rows[0]?.n).toBe(0)
    } finally {
      await admin.query("ROLLBACK")
    }
  }, 15_000)

  it("is no longer told of a deleted session, which the check then ends", async () => {
    const check = new SessionCheck(filter, 1_000, () => {})
    let ended = 0
    check.add("socket", () => ended++)
    check.watch("socket", { session_id: LIVE })
    await check.sweep()
    expect(ended).toBe(0)

    await admin.query("DELETE FROM auth.sessions WHERE id = $1", [LIVE])
    await check.sweep()

    expect(ended).toBe(1)
  })
})
