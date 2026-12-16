import { Command } from "commander"
import { afterEach, describe, expect, it, vi } from "vitest"
import { NoStackRunning } from "../src/host-database.js"

/**
 * FF-27: `db connection-string` on a linked Cloud project answered "The local stack isn't running":
 * it resolved the local database before it looked at the link, though Cloud's string comes from the
 * control plane and the local stack has nothing to do with it.
 *
 * The Cloud answer now comes from the environment's gateway connection details: session on 5432
 * and transaction on 6432, through db.<tenantDomain> with `<role>.<tenant>` usernames.
 */

const printed: string[] = []
const fetched: Array<{ path: string; method: string }> = []

vi.mock("../src/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/config.js")>()),
  loadConfig: () => ({ project: { name: "app" } }),
}))
vi.mock("../src/link.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/link.js")>()),
  loadProjectLink: () => ({ kind: "cloud", projectRef: "app" }),
}))
vi.mock("../src/host-database.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/host-database.js")>()),
  resolveHostDatabaseUrl: () => {
    throw new NoStackRunning()
  },
}))
vi.mock("../src/resolve-target.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/resolve-target.js")>()),
  resolveTarget: () => ({ mode: "cloud", projectRef: "abc123", apiBaseUrl: "https://api.example", apiPrefix: "/api/v1", token: "t", link: null }),
}))
vi.mock("../src/target-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/target-client.js")>()),
  targetFetch: async (_base: string, _prefix: string, opts: { method: string; path: string }) => {
    fetched.push({ path: opts.path, method: opts.method })
    return {
      database: {
        host: "db.supatype.io",
        port: { session: 5432, transaction: 6432 },
        username: "abc123_role.abc123",
        database: "abc123",
        session: "postgresql://abc123_role.abc123:[PASSWORD]@db.supatype.io:5432/abc123?sslmode=require",
        transaction: "postgresql://abc123_role.abc123:[PASSWORD]@db.supatype.io:6432/abc123?sslmode=require",
      },
    }
  },
}))
vi.mock("../src/ui/messages.js", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>()
  return { ...original, plain: (line = "") => printed.push(line), error: (line: string) => printed.push(`error: ${line}`) }
})

const { registerDb } = await import("../src/commands/db.js")

afterEach(() => {
  printed.length = 0
  fetched.length = 0
  process.exitCode = undefined
})

async function run(argv: string[]): Promise<void> {
  const program = new Command().exitOverride()
  registerDb(program)
  await program.parseAsync(["node", "supatype", ...argv])
}

describe("db connection-string on a linked Cloud project", () => {
  it("prints the gateway session string from /connection", async () => {
    await run(["db", "connection-string"])
    expect(process.exitCode).toBeUndefined()
    expect(fetched).toEqual([{ method: "GET", path: "/projects/abc123/environments/production/connection" }])
    expect(printed[0]).toBe("postgresql://abc123_role.abc123:[PASSWORD]@db.supatype.io:5432/abc123?sslmode=require")
    expect(printed.join("\n")).toContain("Replace [PASSWORD]")
  })

  it("prints the transaction string with --transaction", async () => {
    await run(["db", "connection-string", "--transaction"])
    expect(printed[0]).toBe("postgresql://abc123_role.abc123:[PASSWORD]@db.supatype.io:6432/abc123?sslmode=require")
  })

  it("asks for the requested environment", async () => {
    await run(["db", "connection-string", "--env", "staging"])
    expect(fetched[0]?.path).toBe("/projects/abc123/environments/staging/connection")
  })
})
