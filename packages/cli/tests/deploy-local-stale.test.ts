import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Command } from "commander"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { projectConfig } from "./support/project-config.js"

/** `deploy --local` to a database the project does not run is held to push's checks: it once went round them. */
const state = vi.hoisted(() => ({ external: true, sha256: "", pushes: [] as unknown[] }))

vi.mock("../src/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/config.js")>()),
  loadConfig: () => projectConfig(),
  loadSchemaAst: () => ({ version: 2, models: [], storageBuckets: [] }),
}))
vi.mock("../src/project-config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/project-config.js")>()),
  usesExternalDatabase: () => state.external,
}))
vi.mock("../src/host-database.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/host-database.js")>()),
  resolveHostDatabaseUrl: () => ({ dsn: "postgres://db.example.test/app" }),
}))
vi.mock("../src/stack-engine.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/stack-engine.js")>()),
  stackEngine: async () => undefined,
  engineRequestIn: async () => ({ operations: [{ type: "add_column", table: "a", column: "b", risk: "safe" }] }),
}))
vi.mock("../src/resolve-target.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/resolve-target.js")>()),
  targetListMigrations: async () => [
    {
      id: 1, name: "theirs", hash: "h", appliedAt: "2026-12-26", rolledBack: false, engineVersion: "0.18.0", status: "applied",
      schemaSourcesManifest: { files: [{ path: "schema/index.ts", sha256: state.sha256 }] },
    },
  ],
  targetSchemaPush: async (_target: unknown, _ast: unknown, opts: unknown) => {
    state.pushes.push(opts)
    return { status: "applied" }
  },
}))

const { rootProgram } = await import("../src/cli.js")
const { registerDeploy } = await import("../src/commands/deploy.js")

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex")
const MINE = "export type A = 1\n"
let dir = ""
let originalCwd = ""

async function deploy(...args: string[]): Promise<void> {
  const program = rootProgram().exitOverride()
  registerDeploy(program as Command)
  await program.parseAsync(["node", "supatype", "deploy", "--local", "--schema-only", ...args]).catch(() => undefined)
}

beforeEach(() => {
  originalCwd = process.cwd()
  dir = mkdtempSync(join(tmpdir(), "supatype-deploy-local-"))
  process.chdir(dir)
  mkdirSync("schema")
  writeFileSync(join("schema", "index.ts"), MINE)
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...args], { stdio: "ignore" })
  git("init", "-q")
  git("add", ".")
  git("commit", "-q", "-m", "schema")
  state.external = true
  state.pushes = []
  state.sha256 = sha256("export type A = 2\n")
  for (const stream of ["log", "error", "warn"] as const) vi.spyOn(console, stream).mockImplementation(() => undefined)
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("exit")
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  process.chdir(originalCwd)
  rmSync(dir, { recursive: true, force: true })
})

describe("supatype deploy --local", () => {
  it("stops when the database's newest push has changes this branch does not, unless told to go over it", async () => {
    await deploy()
    expect(state.pushes).toHaveLength(0)
    await deploy("--force-over-newer")
    expect(state.pushes).toHaveLength(1)
  })

  it("says which push it was planned on, and stores its schema files", async () => {
    state.sha256 = sha256(MINE)
    await deploy()
    expect(state.pushes[0]).toMatchObject({ expect: { expect_latest: "theirs" }, schemaSources: { manifest: { fileCount: 1 } } })
  })

  it("checks nothing on the project's own stack", async () => {
    state.external = false
    await deploy()
    expect(state.pushes[0]).toMatchObject({ expect: undefined })
  })
})
