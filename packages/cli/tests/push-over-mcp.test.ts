import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import type { Command } from "commander"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { projectConfig } from "./support/project-config.js"

/**
 * `supatype push` to Cloud refuses to undo a change the hosted MCP made: when the environment's last
 * push came from the MCP and these schema files differ from it, the push stops and says to run
 * `supatype pull --deployed`. `--force-over-mcp` pushes anyway, an older Cloud with no such route
 * is pushed to as before. The hook handler code deployed there is compared too: a push that would
 * replace a hook the MCP changed stops the same way. The push sends no `@supatype/types` version: Cloud compiles with its own.
 */

const state = vi.hoisted(() => ({
  lastPush: undefined as unknown,
  hooks: undefined as unknown,
  pushes: [] as Array<{ optionNames: string[] }>,
  askedEnvironment: [] as Array<string | undefined>,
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
vi.mock("../src/schema-sources.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/schema-sources.js")>()),
  buildSchemaSourcesPayload: () => null,
}))
vi.mock("../src/type-generation.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/type-generation.js")>()),
  writeGeneratedTypes: async () => [],
}))
vi.mock("@supatype/schema-extract/type-extractor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@supatype/schema-extract/type-extractor")>()),
  collectSchemaSourcePaths: () => ({ entryPoint: "schema/index.ts", files: [{ relativePath: "schema/index.ts", absolutePath: "x", sha256: "local", bytes: 1 }] }),
}))
vi.mock("../src/rest-ready.js", () => ({ waitForRestReady: async () => true }))
vi.mock("../src/target-client.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/target-client.js")>()
  return {
    ...original,
    targetFetch: async (_base: string, _prefix: string, opts: { path: string; environment?: string }) => {
      if (opts.path.endsWith("/hooks/sources")) {
        if (state.hooks === "404") throw new original.TargetApiError("not found", 404)
        return state.hooks
      }
      if (!opts.path.endsWith("/schema/last-push")) return {}
      state.askedEnvironment.push(opts.environment)
      if (state.lastPush === "404") throw new original.TargetApiError("not found", 404)
      return state.lastPush
    },
  }
})
vi.mock("../src/resolve-target.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/resolve-target.js")>()),
  targetListMigrations: async () => [],
  targetSchemaDiff: async () => ({ operations: [] }),
  targetSchemaPush: async (_target: unknown, _ast: unknown, opts: Record<string, unknown>) => {
    state.pushes.push({ optionNames: Object.keys(opts) })
    return { status: "up_to_date" }
  },
  requireTargetFeatures: async () => undefined,
  schemaPgSchema: () => "public",
}))
vi.mock("../src/ui/progress.js", () => ({ withSpinner: (_: string, run: () => unknown) => run() }))

const { rootProgram } = await import("../src/cli.js")
const { registerPush } = await import("../src/commands/push.js")

let dir = ""
let originalCwd = ""
let said: string[] = []

function linkToCloud(): void {
  const environment = { name: "production", apiUrl: "https://prod.example.test", token: "prod-token", linkedAt: "x" }
  const link = { version: 1, kind: "cloud", projectRef: "acme", defaultEnvironment: "production", linkedAt: "x", environments: { production: environment } }
  writeFileSync(join(dir, ".supatype", "link.json"), JSON.stringify({ ...link, token: "pat", orgId: "org1", cloudApiUrl: "https://api.example.test" }))
}

async function push(...args: string[]): Promise<void> {
  const program = rootProgram().exitOverride()
  registerPush(program as Command)
  await program.parseAsync(["node", "supatype", "push", "--yes", ...args])
}

const viaMcp = (sha256: string): unknown => ({ via: "mcp", migration: "m1", sources: [{ path: "schema/index.ts", sha256 }], pushedAt: "x" })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "supatype-over-mcp-"))
  mkdirSync(join(dir, ".supatype"), { recursive: true })
  originalCwd = process.cwd()
  process.chdir(dir)
  state.pushes.length = 0
  state.hooks = { handlers: [] }
  state.askedEnvironment.length = 0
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

describe("supatype push after the hosted MCP pushed", () => {
  it("stops when the last push came from the MCP and the files differ, naming pull --deployed", async () => {
    state.lastPush = viaMcp("theirs")
    await push()
    expect(state.pushes).toEqual([])
    expect(process.exitCode).toBe(1)
    expect(said.join("\n")).toContain("supatype pull --deployed")
    expect(state.askedEnvironment).toEqual(["production"])
  })

  it("pushes anyway with --force-over-mcp", async () => {
    state.lastPush = viaMcp("theirs")
    await push("--force-over-mcp")
    expect(state.pushes).toHaveLength(1)
  })

  it("pushes when the files are the ones the MCP pushed", async () => {
    state.lastPush = viaMcp("local")
    await push()
    expect(state.pushes).toHaveLength(1)
  })

  it("pushes when the last push came from the CLI, and when Cloud has no such route", async () => {
    state.lastPush = { via: "cli", migration: "m1", sources: [{ path: "schema/index.ts", sha256: "theirs" }] }
    await push()
    state.lastPush = "404"
    await push()
    expect(state.pushes).toHaveLength(2)
  })

  it("stops when the schema is the MCP's but a hook handler it deployed is not here", async () => {
    state.lastPush = viaMcp("local")
    state.hooks = { handlers: [{ name: "moderate-post", source: "export default () => 1\n" }] }
    await push()
    expect(state.pushes).toEqual([])
    expect(process.exitCode).toBe(1)
    expect(said.join("\n")).toContain("moderate-post")
    expect(said.join("\n")).toContain("supatype pull --deployed")
  })

  it("pushes over a changed hook with --force-over-mcp, and when Cloud has no hook sources route", async () => {
    state.lastPush = viaMcp("local")
    state.hooks = { handlers: [{ name: "moderate-post", source: "x" }] }
    await push("--force-over-mcp")
    state.hooks = "404"
    await push()
    expect(state.pushes).toHaveLength(2)
  })

  it("does not look at hooks when the last push came from the CLI", async () => {
    state.lastPush = { via: "cli", migration: "m1", sources: [{ path: "schema/index.ts", sha256: "local" }] }
    state.hooks = { handlers: [{ name: "moderate-post", source: "x" }] }
    await push()
    expect(state.pushes).toHaveLength(1)
  })

  it("sends no @supatype/types version with the push", async () => {
    state.lastPush = "404"
    await push()
    expect(state.pushes).toHaveLength(1)
    expect(state.pushes[0]?.optionNames).not.toContain("typesVersion")
  })
})

describe("which sources of the last push are guarded", () => {
  const sources = [{ path: "schema/index.ts", sha256: "theirs" }]

  it.each(["builder", "something-new"])("stops when the last push came via %s", async (via) => {
    state.lastPush = { via, migration: "m1", sources }
    await push()
    expect(state.pushes).toEqual([])
    expect(process.exitCode).toBe(1)
  })

  it.each([{ via: "cli" }, { via: "github" }, { via: null }, {}])("pushes after %o", async (from) => {
    state.lastPush = { ...from, migration: "m1", sources }
    await push()
    expect(state.pushes).toHaveLength(1)
  })

  it.each([
    [{ via: "mcp" }, "came from the hosted MCP,"],
    [{ via: "mcp", agent: "builder" }, "came from the Supatype app builder,"],
    [{ via: "mcp", agent: "something-new" }, "came from another agent,"],
    [{ via: "something-new" }, "came from another agent,"],
  ])("words %o over changed schema files and over changed hooks", async (from, words) => {
    state.lastPush = { ...from, migration: "m1", sources }
    await push()
    expect(said.join("\n")).toContain(words)
    said.length = 0
    state.lastPush = { ...from, migration: "m1", sources: [{ path: "schema/index.ts", sha256: "local" }] }
    state.hooks = { handlers: [{ name: "moderate-post", source: "x" }] }
    await push()
    expect(said.join("\n")).toContain(words)
  })
})
