import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Command } from "commander"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TargetApiError, type TargetFetchOptions } from "../src/target-client.js"
import type { DeployTarget } from "../src/resolve-target.js"
import { validateProjectConfig, type SupatypeProjectConfig } from "../src/project-config.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"
import { projectConfig } from "./support/project-config.js"

const state = vi.hoisted(() => ({
  calls: [] as TargetFetchOptions[],
  answers: [] as Array<unknown | Error>,
  pushes: 0,
  config: undefined as unknown,
}))

vi.mock("../src/target-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/target-client.js")>()),
  targetFetch: async (_base: string, _prefix: string, opts: TargetFetchOptions) => {
    state.calls.push(opts)
    if (opts.path.endsWith("/settings/config")) {
      const next = state.answers.shift()
      if (next instanceof Error) throw next
      return next ?? {}
    }
    if (opts.path.endsWith("/schema/last-push")) return { via: "cli", migration: null, sources: null }
    if (opts.path.endsWith("/hooks/sources")) return { handlers: [] }
    return {}
  },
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
vi.mock("../src/rest-ready.js", () => ({ waitForRestReady: async () => true }))
vi.mock("../src/resolve-target.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/resolve-target.js")>()),
  targetListMigrations: async () => [],
  targetSchemaDiff: async () => ({ operations: [] }),
  targetSchemaPush: async () => {
    state.pushes += 1
    return { status: "up_to_date" }
  },
  requireTargetFeatures: async () => undefined,
  schemaPgSchema: () => "public",
}))
vi.mock("../src/ui/progress.js", () => ({ withSpinner: (_: string, run: () => unknown) => run() }))

const { pushSettingsConfig, settingsConfigBody } = await import("../src/settings-push.js")
const { rootProgram } = await import("../src/cli.js")
const { registerPush } = await import("../src/commands/push.js")

const cloud: DeployTarget = { mode: "cloud", environment: "production", projectRef: "abc", apiBaseUrl: "https://api.example.test", apiPrefix: "/api/v1", token: "t", link: null }

const config = (extra: Record<string, unknown> = {}): SupatypeProjectConfig =>
  validateProjectConfig(
    { project: { name: "acme" }, server: { mode: "standalone" }, app: { mode: "none" }, database: { provider: "docker" }, versions: { postgres: "17.2", deno: DENO_RELEASE_PIN }, ...extra },
    "supatype.config.ts",
  )

let dir = ""
let originalCwd = ""
let said: string[] = []

beforeEach(() => {
  state.calls.length = 0
  state.answers.length = 0
  state.pushes = 0
  state.config = projectConfig()
  said = []
  process.exitCode = undefined
  dir = mkdtempSync(join(tmpdir(), "supatype-settings-push-"))
  mkdirSync(join(dir, ".supatype"), { recursive: true })
  originalCwd = process.cwd()
  process.chdir(dir)
  const environment = { name: "production", apiUrl: "https://prod.example.test", token: "prod-token", linkedAt: "x" }
  const link = { version: 1, kind: "cloud", projectRef: "acme", defaultEnvironment: "production", linkedAt: "x", environments: { production: environment }, token: "pat", orgId: "org1", cloudApiUrl: "https://api.example.test" }
  writeFileSync(join(dir, ".supatype", "link.json"), JSON.stringify(link))
  for (const key of ["SUPATYPE_PROJECT_NAME", "SUPATYPE_ACCESS_TOKEN"]) vi.stubEnv(key, "")
  for (const method of ["log", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void said.push(args.join(" ")))
})

afterEach(() => {
  process.chdir(originalCwd)
  process.exitCode = undefined
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

async function push(...args: string[]): Promise<void> {
  const program = rootProgram().exitOverride()
  registerPush(program as Command)
  await program.parseAsync(["node", "supatype", "push", "--yes", ...args])
}

describe("push settings body", () => {
  it("sends only the settings the config declares", () => {
    const body = settingsConfigBody(
      config({
        mcp: { app: { enabled: true, name: "Acme" } },
        publishing: { draft_visibility: ["admin"], preview: { default_ttl: 300 } },
        realtime: { channels: "declared" },
      }),
    )
    expect(body).toEqual({
      appMcp: { enabled: true, name: "Acme" },
      publishing: { draftVisibility: ["admin"], previewDefaultTtl: 300 },
      realtime: { channels: "declared" },
    })
  })

  it("leaves out the rich text settings, which Cloud refuses here and gets with the schema", () => {
    const admin = { richText: { imageBucket: "media", embeds: ["vimeo"], imageHosts: ["images.unsplash.com"] } }
    expect(settingsConfigBody(config({ admin }))).toBeUndefined()
    expect(settingsConfigBody(config({ admin, realtime: { channels: "declared" } }))).toEqual({ realtime: { channels: "declared" } })
  })

  it("sends the sites that may frame the hosted one, trimmed and each once, and an empty list as one", () => {
    expect(settingsConfigBody(config({ site: { frameAncestors: [" https://Partner.example.com/ ", "https://partner.example.com", "*"] } }))).toEqual({
      site: { frameAncestors: ["https://partner.example.com", "*"] },
    })
    expect(settingsConfigBody(config({ site: { frameAncestors: [] } }))).toEqual({ site: { frameAncestors: [] } })
    expect(settingsConfigBody(config({ site: {} }))).toBeUndefined()
  })

  it("sends nothing when the config has no settings", () => {
    expect(settingsConfigBody(config())).toBeUndefined()
  })

  it("refuses invalid settings values", () => {
    expect(() => settingsConfigBody(config({ realtime: { recheckSeconds: 0 } }))).toThrow("realtime.recheckSeconds")
  })
})

describe("push settings to Cloud", () => {
  it("sends declared settings and skips old Clouds without the route", async () => {
    expect(await pushSettingsConfig(config({ realtime: { channels: "declared" } }), cloud)).toBe(false)
    expect(state.calls[0]).toMatchObject({ method: "PUT", path: "/projects/abc/settings/config", body: { realtime: { channels: "declared" } } })
    state.answers = [new TargetApiError("not found", 404)]
    expect(await pushSettingsConfig(config({ realtime: { channels: "declared" } }), cloud)).toBe(false)
    expect(await pushSettingsConfig(config({ realtime: { channels: "declared" } }), { ...cloud, mode: "self-host" })).toBe(false)
  })

  it("refuses a 409 settings_differ listing the keys and pointing to pull --deployed", async () => {
    state.answers = [new TargetApiError("Settings differ", 409, "settings_differ", { error: "settings_differ", keys: ["realtime.channels", "mcp.app.enabled"] })]
    const stopped = await pushSettingsConfig(config({ realtime: { channels: "declared" } }), cloud)
    expect(stopped).toBe(true)
    expect(process.exitCode).toBe(1)
    const text = said.join("\n")
    expect(text).toContain("realtime.channels")
    expect(text).toContain("mcp.app.enabled")
    expect(text).toContain("supatype pull --deployed")
    expect(text).toContain("--force-over-deployed")
  })

  it("sends force true with --force-over-deployed", async () => {
    expect(await pushSettingsConfig(config({ realtime: { channels: "declared" } }), cloud, { forceOverDeployed: true })).toBe(false)
    expect(state.calls[0]?.body).toEqual({ realtime: { channels: "declared" }, force: true })
  })
})

describe("supatype push with settings", () => {
  it("pushes an ordinary local edit normally", async () => {
    state.config = projectConfig({ project: { name: "acme" }, realtime: { channels: "declared", recheckSeconds: 120 } })
    await push()
    expect(process.exitCode).toBeUndefined()
    expect(state.pushes).toBe(1)
    const call = state.calls.find((entry) => entry.path.endsWith("/settings/config"))
    expect(call?.body).toEqual({ realtime: { channels: "declared", recheckSeconds: 120 } })
  })

  it("pushes a project with rich text settings, sending them with the schema only", async () => {
    state.config = projectConfig({ project: { name: "acme" }, admin: { richText: { imageBucket: "media" } } })
    await push()
    expect(process.exitCode).toBeUndefined()
    expect(state.pushes).toBe(1)
    expect(state.calls.some((entry) => entry.path.endsWith("/settings/config"))).toBe(false)
  })

  it("stops before the schema on a conflict and pushes with --force-over-deployed", async () => {
    state.config = projectConfig({ project: { name: "acme" }, realtime: { channels: "declared" } })
    state.answers = [new TargetApiError("Settings differ", 409, "settings_differ", { error: "settings_differ", keys: ["realtime.channels"] })]
    await push()
    expect(process.exitCode).toBe(1)
    expect(state.pushes).toBe(0)
    expect(said.join("\n")).toContain("realtime.channels")

    await push("--force-over-deployed")
    expect(state.pushes).toBe(1)
    const call = state.calls.filter((entry) => entry.path.endsWith("/settings/config")).at(-1)
    expect(call?.body).toEqual({ realtime: { channels: "declared" }, force: true })
  })
})
