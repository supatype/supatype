import { readFileSync } from "node:fs"
import pg from "pg"

/**
 * Applies the test schema once, as a superuser, when a database is configured. Without one the
 * database suites skip. `SUPATYPE_SERVER_TEST_ADMIN_URL` is the superuser; the suites themselves
 * connect with `SUPATYPE_SERVER_TEST_DB_URL`, a role that bypasses row rules as a project's own does.
 */
export default async function setup(): Promise<void> {
  const url = process.env["SUPATYPE_SERVER_TEST_ADMIN_URL"] ?? process.env["SUPATYPE_SERVER_TEST_DB_URL"]
  if (url === undefined || url === "") return
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    await client.query(readFileSync(new URL("./fixtures/schema.sql", import.meta.url), "utf8"))
  } finally {
    await client.end()
  }
}
