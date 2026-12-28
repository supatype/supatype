import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Command } from "commander"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { projectConfig } from "./support/project-config.js"

/**
 * `supatype push` compares the schema files of the environment's newest push with this checkout's git
 * history. Content this branch has never held is somebody else's newer change, which the push would
 * undo (a tightened access rule put back, say), so it stops. `--force-over-newer` pushes anyway.
 * The git repositories here are real ones.
 */

interface Migration {
  name: string
  files: Record<string, string> | null
  rolledBack?: boolean
  status?: string
  pushedVia?: string
}

const state = vi.hoisted(() => ({
  migrations: [] as unknown[],
  listFails: false,
  operations: [] as unknown[],
  pushes: 0,
  config: undefined as unknown,
}))

vi.mock("../src/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/config.js")>()),
  loadConfig: () => state.config,
  loadSchemaAst: () => ({ version: 2, models: [], storageBuckets: [] }),
}))
vi.mock("../src/model-hooks.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/model-hooks.js")>()),
  validateModelHooks: () => [],
  validateModelValidators: () => [],
  syncManifestHooks: () => false,
  writeHooksModule: () => null,
}))
vi.mock("../src/service-role-check.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/service-role-check.js")>()),
  checkServiceRoleRoutes: () => ({ warnings: [], missing: [] }),
  serviceRoleProblemLines: () => [],
}))
vi.mock("../src/engine-floor.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/engine-floor.js")>()),
  assertEngineSupportsSchema: () => undefined,
}))
vi.mock("../src/type-generation.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/type-generation.js")>()),
  writeGeneratedTypes: async () => [],
}))
vi.mock("../src/rest-ready.js", () => ({ waitForRestReady: async () => true }))
vi.mock("../src/target-client.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/target-client.js")>()
  return {
    ...original,
    targetFetch: async (_base: string, _prefix: string, opts: { path: string }) => {
      if (opts.path.endsWith("/schema/last-push")) throw new original.TargetApiError("not found", 404)
      return {}
    },
  }
})
vi.mock("../src/resolve-target.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/resolve-target.js")>()),
  targetSchemaDiff: async () => ({ operations: state.operations }),
  targetListMigrations: async () => {
    if (state.listFails) throw new Error("no such route")
    return state.migrations
  },
  targetSchemaPush: async () => {
    state.pushes += 1
    return { status: "applied", name: "mine", message: "Migration applied." }
  },
  requireTargetFeatures: async () => undefined,
  schemaPgSchema: () => "public",
}))
vi.mock("../src/ui/progress.js", () => ({ withSpinner: (_: string, run: () => unknown) => run() }))

const { rootProgram } = await import("../src/cli.js")
const { registerPush } = await import("../src/commands/push.js")
const { pushSchemaToLinkedProject } = await import("../src/commands/cloud.js")
const { defaultPushDeps, pushProject } = await import("../src/push-project.js")

const FILE = "schema/index.ts"
const BASE = "export type A = 1\n"
const THEIRS = "export type A = 2\n"
const MINE = "export type A = 1\nexport type B = 1\n"

let dir = ""
let originalCwd = ""
let said: string[] = []

function git(...args: string[]): string {
  const identity = ["-c", "user.name=Test", "-c", "user.email=test@example.test", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"]
  return execFileSync("git", [...identity, ...args], { cwd: process.cwd(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
}

function write(content: string): void {
  mkdirSync("schema", { recursive: true })
  writeFileSync(FILE, content)
}

function commit(content: string): void {
  write(content)
  git("add", "schema")
  git("commit", "-q", "-m", "schema")
}

/** The target's history, newest first. */
function deployed(...migrations: Migration[]): void {
  state.migrations = migrations.map((migration, index) => ({
    id: 100 - index,
    name: migration.name,
    hash: "h",
    appliedAt: "2026-12-26 10:00:00+00",
    rolledBack: migration.rolledBack ?? false,
    engineVersion: "0.18.0",
    status: migration.status ?? "applied",
    pushedBy: "ana@example.test",
    pushedVia: migration.pushedVia ?? "cli",
    schemaSourcesManifest:
      migration.files === null
        ? null
        : { files: Object.entries(migration.files).map(([path, text]) => ({ path, sha256: createHash("sha256").update(text).digest("hex"), bytes: text.length })) },
  }))
}

function linkToCloud(environment = "production"): void {
  const entry = { name: environment, apiUrl: "https://prod.example.test", token: "prod-token", linkedAt: "x" }
  const link = { version: 1, kind: "cloud", projectRef: "acme", defaultEnvironment: environment, linkedAt: "x", environments: { [environment]: entry } }
  mkdirSync(".supatype", { recursive: true })
  writeFileSync(join(".supatype", "link.json"), JSON.stringify({ ...link, token: "pat", orgId: "org1", cloudApiUrl: "https://api.example.test" }))
}

async function push(...args: string[]): Promise<string> {
  const program = rootProgram().exitOverride()
  registerPush(program as Command)
  await program.parseAsync(["node", "supatype", "push", "--yes", ...args])
  return said.join("\n")
}

/** A `main` holding BASE, and a branch from it holding MINE, checked out. */
function branchFromBase(): void {
  git("init", "-q", "-b", "main")
  commit(BASE)
  git("checkout", "-q", "-b", "mine")
  commit(MINE)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "supatype-stale-push-"))
  originalCwd = process.cwd()
  process.chdir(dir)
  state.pushes = 0
  state.listFails = false
  state.operations = [{ kind: "add_table", table: "b", risk: "safe" }]
  state.config = projectConfig({ project: { name: "acme" }, provider: "docker", database: { provider: "docker" } })
  said = []
  for (const key of ["SUPATYPE_PROJECT_NAME", "SUPATYPE_ACCESS_TOKEN"]) vi.stubEnv(key, "")
  for (const method of ["log", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void said.push(args.join(" ")))
  process.exitCode = undefined
  linkToCloud()
})

afterEach(() => {
  process.chdir(originalCwd)
  process.exitCode = undefined
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

describe("supatype push from a branch without the newest deployed schema", () => {
  it("stops, naming the push, who made it, the files and the way on", async () => {
    branchFromBase()
    deployed({ name: "tighten_access", files: { [FILE]: THEIRS } }, { name: "base", files: { [FILE]: BASE } })
    const output = await push()
    expect(state.pushes).toBe(0)
    expect(process.exitCode).toBe(1)
    for (const part of ["tighten_access", "ana@example.test", FILE, "production", "--force-over-newer"]) expect(output).toContain(part)
  })

  it("still checks a push recorded as made through Cloud, as every Cloud push is", async () => {
    branchFromBase()
    deployed({ name: "tighten_access", files: { [FILE]: THEIRS }, pushedVia: "cloud" })
    await push()
    expect(state.pushes).toBe(0)
  })

  it("pushes anyway with --force-over-newer", async () => {
    branchFromBase()
    deployed({ name: "tighten_access", files: { [FILE]: THEIRS } })
    await push("--force-over-newer")
    expect(state.pushes).toBe(1)
  })

  it("stops when the deployed schema has a file this branch never had", async () => {
    branchFromBase()
    deployed({ name: "add_orders", files: { [FILE]: BASE, "schema/orders.ts": "export type O = 1\n" } })
    expect(await push()).toContain("schema/orders.ts")
    expect(state.pushes).toBe(0)
  })

  it("looks past a newer push that stored no files", async () => {
    branchFromBase()
    deployed({ name: "no_files", files: null }, { name: "tighten_access", files: { [FILE]: THEIRS } })
    await push()
    expect(state.pushes).toBe(0)
  })

  it("stops for a push made from this same checkout on another branch and never committed", async () => {
    branchFromBase()
    git("checkout", "-q", "main")
    write(THEIRS)
    deployed({ name: "base", files: { [FILE]: BASE } })
    await push()
    expect(state.pushes).toBe(1)
    git("checkout", "-q", "-f", "mine")
    deployed({ name: "mine", files: { [FILE]: THEIRS } })
    await push()
    expect(state.pushes).toBe(1)
  })
})

describe("the other ways to push a schema", () => {
  it("stops supatype deploy too, and takes its --force-over-newer", async () => {
    branchFromBase()
    deployed({ name: "tighten_access", files: { [FILE]: THEIRS } })
    await expect(pushSchemaToLinkedProject(dir, { env: "production" })).rejects.toThrow("tighten_access")
    expect(state.pushes).toBe(0)
    await pushSchemaToLinkedProject(dir, { env: "production", forceOverNewer: true })
    expect(state.pushes).toBe(1)
  })

  it("answers the MCP push tool with a refusal, which a confirmation does not lift", async () => {
    branchFromBase()
    deployed({ name: "tighten_access", files: { [FILE]: THEIRS } })
    const outcome = await pushProject(dir, { confirmDestructive: true }, defaultPushDeps)
    expect(outcome).toMatchObject({ status: "refused", reason: "stale-branch" })
    expect(state.pushes).toBe(0)
  })
})

describe("supatype push that undoes nobody's change", () => {
  it("pushes once the branch has merged the deployed change", async () => {
    branchFromBase()
    git("checkout", "-q", "main")
    commit(THEIRS)
    git("checkout", "-q", "mine")
    git("merge", "-q", "-s", "ours", "--no-edit", "main")
    deployed({ name: "tighten_access", files: { [FILE]: THEIRS } })
    await push()
    expect(state.pushes).toBe(1)
  })

  it("pushes over an older schema of its own, squash merged so the commit pushed is gone", async () => {
    git("init", "-q", "-b", "main")
    commit(BASE)
    commit(THEIRS)
    commit(MINE)
    deployed({ name: "from_the_branch", files: { [FILE]: THEIRS } })
    await push()
    expect(state.pushes).toBe(1)
  })

  it("pushes when a file the deployed schema has was deleted here since", async () => {
    git("init", "-q", "-b", "main")
    write(BASE)
    writeFileSync("schema/old.ts", "export type Old = 1\n")
    git("add", "schema")
    git("commit", "-q", "-m", "schema")
    git("rm", "-q", "schema/old.ts")
    git("commit", "-q", "-m", "drop old")
    deployed({ name: "with_old", files: { [FILE]: BASE, "schema/old.ts": "export type Old = 1\n" } })
    await push()
    expect(state.pushes).toBe(1)
  })

  it("pushes again over its own uncommitted push on the same branch", async () => {
    branchFromBase()
    deployed({ name: "base", files: { [FILE]: BASE } })
    write("export type Draft = 1\n")
    await push()
    deployed({ name: "mine", files: { [FILE]: "export type Draft = 1\n" } })
    write("export type Draft = 2\n")
    await push()
    expect(state.pushes).toBe(2)
  })

  it("takes a file pushed with Windows line endings as the one git holds", async () => {
    branchFromBase()
    deployed({ name: "base", files: { [FILE]: BASE.replaceAll("\n", "\r\n") } })
    await push()
    expect(state.pushes).toBe(1)
  })

  it("compares a project in a subdirectory of its repository", async () => {
    git("init", "-q", "-b", "main")
    mkdirSync("app")
    process.chdir("app")
    linkToCloud()
    commit(BASE)
    commit(MINE)
    deployed({ name: "base", files: { [FILE]: BASE } })
    await push()
    expect(state.pushes).toBe(1)
    deployed({ name: "tighten_access", files: { [FILE]: THEIRS } })
    await push()
    expect(state.pushes).toBe(1)
  })

  it.each([
    ["a rolled back push", { rolledBack: true }],
    ["a push that failed", { status: "failed" }],
  ])("does not count %s", async (_what, how) => {
    branchFromBase()
    deployed({ name: "gone", files: { [FILE]: THEIRS }, ...how }, { name: "base", files: { [FILE]: BASE } })
    await push()
    expect(state.pushes).toBe(1)
  })

  it("does not stop a push that changes nothing, or one to a preview environment", async () => {
    branchFromBase()
    deployed({ name: "tighten_access", files: { [FILE]: THEIRS } })
    state.operations = []
    await push()
    state.operations = [{ kind: "add_table", table: "b", risk: "safe" }]
    linkToCloud("preview")
    await push()
    expect(state.pushes).toBe(2)
  })
})

describe("supatype push where the history cannot be read", () => {
  it("pushes from a shallow clone, saying the check was skipped and how to turn it on", async () => {
    branchFromBase()
    const origin = process.cwd()
    git("clone", "-q", "--depth", "1", "--branch", "mine", `file://${origin}`, "clone")
    process.chdir("clone")
    linkToCloud()
    deployed({ name: "tighten_access", files: { [FILE]: THEIRS } })
    expect(await push()).toContain("fetch-depth: 0")
    expect(state.pushes).toBe(1)
  })

  it("pushes from a project that is not in git", async () => {
    write(MINE)
    deployed({ name: "tighten_access", files: { [FILE]: THEIRS } })
    await push()
    expect(state.pushes).toBe(1)
  })

  it("pushes when the target cannot list its migrations", async () => {
    branchFromBase()
    state.listFails = true
    await push()
    expect(state.pushes).toBe(1)
  })
})
