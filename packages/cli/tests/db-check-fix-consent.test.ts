import { Command } from "commander"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { CheckResult, PreflightReport } from "../src/db-preflight.js"

/**
 * `db check --fix` shows the SQL it is about to run, and asks first when that SQL gives a role more
 * access. These runs have no terminal, so without `--yes` there is nobody to ask.
 */
const state = vi.hoisted(() => ({
  printed: [] as string[],
  reports: [] as PreflightReport[],
  applied: [] as string[],
}))

vi.mock("../src/ui/messages.js", async (importOriginal) => {
  const record = (message?: string) => {
    state.printed.push(message ?? "")
  }
  return {
    ...(await importOriginal<typeof import("../src/ui/messages.js")>()),
    error: record,
    info: record,
    plain: record,
    warn: record,
  }
})
vi.mock("../src/ui/interactive.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/ui/interactive.js")>()),
  isInteractive: () => false,
}))
vi.mock("../src/db-rows.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/db-rows.js")>()),
  withDatabase: (_url: string, run: (client: object) => Promise<unknown>) => run({}),
}))
vi.mock("../src/db-preflight.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/db-preflight.js")>()),
  runPreflight: async () => state.reports.shift() ?? { results: [], worst: "pass" },
  applyRemedies: async (_client: object, fixable: readonly CheckResult[]) => {
    state.applied.push(...fixable.map((r) => r.id))
  },
}))

const { registerDb } = await import("../src/commands/db.js")

const finding = (over: Partial<CheckResult>): CheckResult => ({
  id: "x",
  title: "X",
  severity: "degrade",
  detail: "lacking",
  ...over,
})
const SCHEMA = finding({ id: "graphql-schema", remedy: "CREATE SCHEMA graphql_public;" })
const ACCESS = finding({
  id: "service-role-access",
  title: "service_role access",
  remedy: "GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;",
  widensAccess: true,
})

async function fix(results: CheckResult[], ...flags: string[]): Promise<string> {
  state.reports = [{ results, worst: "degrade" }]
  const program = new Command().exitOverride()
  registerDb(program)
  const target = ["--connection", "postgres://u@127.0.0.1:1/d", "--schema", "public"]
  await program.parseAsync(["node", "supatype", "db", "check", ...target, "--fix", ...flags])
  return state.printed.join("\n")
}

beforeEach(() => {
  state.printed.length = 0
  state.applied.length = 0
  process.exitCode = undefined
})
afterEach(() => {
  process.exitCode = undefined
})

describe("db check --fix", () => {
  it("changes nothing and fails when a role would gain access and nobody can be asked", async () => {
    const output = await fix([SCHEMA, ACCESS])
    expect(state.applied).toEqual([])
    expect(process.exitCode).toBe(1)
    expect(output).toContain("Re-run with --yes")
  })

  it("applies it with --yes, after showing the SQL", async () => {
    const output = await fix([SCHEMA, ACCESS], "--yes")
    expect(state.applied).toEqual(["graphql-schema", "service-role-access"])
    expect(output).toContain("GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;")
    expect(output.indexOf("GRANT ALL")).toBeLessThan(output.indexOf("Applying"))
  })

  it("does not ask when no role gains access", async () => {
    await fix([SCHEMA])
    expect(state.applied).toEqual(["graphql-schema"])
  })

  // A grant left out for want of ownership is not a server setting, and its SQL is what the owner needs.
  it("says why it left a finding out, and prints that finding's SQL", async () => {
    const output = await fix([{ ...ACCESS, detail: "this role does not own everything there", remedyNeedsOperator: true }])
    expect(state.applied).toEqual([])
    expect(output).toContain("service_role access: this role does not own everything there")
    expect(output).toContain("    GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;")
    expect(output).not.toContain("restart")
  })

  it("does not print the password it was given", async () => {
    const role = finding({ id: "api-roles", remedy: "CREATE ROLE authenticator LOGIN PASSWORD 'it''s-secret';" })
    const output = await fix([role], "--authenticator-password", "it's-secret")
    expect(state.applied).toEqual(["api-roles"])
    expect(output).toContain("PASSWORD '********'")
    expect(output).not.toContain("s-secret")
  })
})
