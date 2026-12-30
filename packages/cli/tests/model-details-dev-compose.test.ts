/**
 * Docker `dev` and `push` write `supatype/generated/models.ts` after a push has applied the schema,
 * from the engine's own admin document: the same answer `admin-config.json` is made from, taken
 * before the project's roles, name and preview addresses are merged into Studio's copy. Driven
 * through the host engine and the schema-engine container, as the generated files around a push are.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { SupatypeProjectConfig } from "../src/project-config.js"
import { generateProjectModels } from "@supatype/schema-extract/models-generator"
import { projectConfig } from "./support/project-config.js"
import { ENGINE_ADMIN_DOCUMENT, PRIVATE_VALUES } from "./fixtures/model-details-admin.js"

const REFUSAL = "3 destructive operation(s) detected. Nothing was applied. Use --force to apply."

/** The engine's refusal of a push over a policy someone removed by hand: its JSON line, then stderr. */
const SECURITY_DRIFT_REFUSAL = [
  JSON.stringify({
    status: "refused",
    reason: "security_drift",
    objects: [{ key: { kind: "policy", schema: "public", parent: "attendee", name: "attendee_update" }, recorded: "USING (true)", live: null }],
  }),
  "Error: 1 object(s) that decide who may read or write were changed outside Supatype; pass --overwrite-drift to put Supatype's definitions back.",
].join("\n")

/** What each engine does with the next push: apply it, answering `applied`, or refuse it with `refusal`. */
const engine = vi.hoisted(() => ({
  refuseUnforced: false,
  refuseAll: false,
  pushes: 0,
  refusal: "",
  applied: { status: "applied" } as Record<string, unknown>,
  /** What a diff answers: the plan `supatype push` shows each role's access from. */
  planned: { operations: [] } as Record<string, unknown>,
}))

/** The schema the next push reads, so a test can change it and put it back. */
const schema = vi.hoisted((): { ast: { version: number; models: string[] } } => ({ ast: { version: 2, models: [] } }))

const engineRequest = vi.hoisted(() => vi.fn<(endpoint: string, body: unknown) => Promise<unknown>>())
const enginePush = vi.hoisted(() => vi.fn<(cwd: string, body: Record<string, unknown>) => Promise<unknown>>())

vi.mock("../src/engine-client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/engine-client.js")>()
  return { ...actual, ensureEngine: vi.fn(async () => undefined), engineRequest, enginePush }
})

/** The compose engine's push: refused or applied on the same terms as the host binary's. */
vi.mock("../src/compose-engine-run.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/compose-engine-run.js")>()),
  spawnComposeEngine: (_target: unknown, args: readonly string[]) => {
    if (args.includes("diff")) {
      return { status: 0, stdout: JSON.stringify(engine.planned), stderr: "", pid: 0, output: [], signal: null }
    }
    engine.pushes += 1
    const refused = engine.refuseAll || (engine.refuseUnforced && !args.includes("--force"))
    return refused
      ? { status: 1, stdout: "", stderr: engine.refusal, pid: 0, output: [], signal: null }
      : { status: 0, stdout: JSON.stringify(engine.applied), stderr: "", pid: 0, output: [], signal: null }
  },
}))

vi.mock("../src/compose-kong.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/compose-kong.js")>()),
  composeServiceIsRunning: () => false,
}))

vi.mock("../src/self-host-compose.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/self-host-compose.js")>()),
  schemaEngineImageForPush: async () => "supatype/schema-engine:test",
  writeSelfHostCompose: (cwd: string) => ({
    dir: join(cwd, ".supatype", "self-host"),
    composePath: join(cwd, ".supatype", "self-host", "docker-compose.yml"),
    kongPath: "",
    nginxPath: "",
    s3ConfigPath: "",
  }),
}))

vi.mock("../src/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/config.js")>()),
  loadSchemaAst: () => schema.ast,
}))

/** `snapshotOptional` as each push passed it: dev's may go without the snapshot, push's may not. */
const snapshotOptional = vi.hoisted((): boolean[] => [])
vi.mock("../src/schema-sources.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/schema-sources.js")>()),
  writeSchemaSourcePushArtifacts: (_cwd: string, optional: boolean) => {
    snapshotOptional.push(optional)
    return null
  },
}))

vi.mock("../src/ui/interactive.js", () => ({ isInteractive: () => false }))

// No stack runs for these projects, and none may be asked about. Each push asked the real Docker
// for a running `supatype-demo` server (`docker ps`) about once a test: a second or more apiece on
// a loaded machine, and an answer that depended on what that machine happened to be running.
const NO_STACK = { devSessionLocked: () => false, runningServerMode: () => undefined }
vi.mock("../src/compose-render-mode.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/compose-render-mode.js")>()
  return {
    ...actual,
    runningStackMode: (cwd: string, name: string) => actual.runningStackMode(cwd, name, NO_STACK),
    composeRenderMode: (cwd: string, name: string) => actual.composeRenderMode(cwd, name, NO_STACK),
    composeRenderOptions: (cwd: string, name: string) => actual.composeRenderOptions(cwd, name, NO_STACK),
  }
})

// Every test imports dev-compose afresh (see loadPush), and the first import transforms its whole
// module graph: 6 to 7 seconds alone, past 22 in a loaded suite, all charged to whichever test ran
// first, which then hit the 30 second timeout. Loaded once here, while the file is collected and no
// test's clock runs, the transforms are cached and each test's import only evaluates the modules.
await Promise.all([
  import("../src/dev-compose.js"),
  import("../src/destructive-consent.js"),
  import("../src/drift-consent.js"),
  import("../src/dev-initial-push.js"),
])

const MODELS = "supatype/generated/models.ts"
const ADMIN = ".supatype/admin-config.json"

let cwd: string

function read(path: string): string {
  return readFileSync(join(cwd, path), "utf8")
}

const HOST_ENGINE: Partial<SupatypeProjectConfig> = {
  provider: "docker",
  overrides: { engine: "/opt/supatype-engine" },
  database: { external: { url: "postgres://app:secret@127.0.0.1:1/app" } },
  admin: { roles: ["secret-admin-role"] },
}
const COMPOSE_ENGINE: Partial<SupatypeProjectConfig> = { provider: "docker", admin: { roles: ["secret-admin-role"] } }

/** One push of a Docker project, as `dev` and `push` both make it. */
async function pushOnce(over: Partial<SupatypeProjectConfig>): Promise<void> {
  vi.resetModules()
  const { runComposeSchemaPush } = await import("../src/dev-compose.js")
  const { selfHostComposePaths } = await import("../src/self-host-compose.js")
  await runComposeSchemaPush(cwd, projectConfig(over), selfHostComposePaths(cwd), "schema/index.ts", "demo", {
    force: false,
    overwriteDrift: false,
    audit: [],
  })
}

/** What the engine answers for the admin document, a fresh copy each time as a real one would be. */
let adminFails = false

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "supatype-dev-models-"))
  adminFails = false
  engine.refuseUnforced = false
  engine.refuseAll = false
  engine.pushes = 0
  engine.applied = { status: "applied" }
  engine.planned = { operations: [] }
  schema.ast = { version: 2, models: [] }
  engineRequest.mockReset()
  engineRequest.mockImplementation(async (endpoint) => {
    if (endpoint === "/admin") {
      if (adminFails) throw new Error("engine exited 1")
      return structuredClone(ENGINE_ADMIN_DOCUMENT)
    }
    return endpoint === "/generate" ? { code: "export type Pushed = 1\n" } : endpoint === "/diff" ? engine.planned : { models: [] }
  })
  enginePush.mockReset()
  enginePush.mockImplementation(async () => {
    engine.pushes += 1
    return engine.applied
  })
  vi.spyOn(console, "log").mockImplementation(() => undefined)
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

describe.each([
  ["the host engine (overrides.engine)", HOST_ENGINE],
  ["the compose schema-engine", COMPOSE_ENGINE],
])("model details around a push through %s", (_name, over) => {
  it("writes models.ts from the engine's admin document, beside the client", async () => {
    await pushOnce(over)
    expect(read(MODELS)).toBe(generateProjectModels(ENGINE_ADMIN_DOCUMENT))
    expect(existsSync(join(cwd, "supatype/generated/client.ts"))).toBe(true)
  })

  it("holds none of what is merged into Studio's copy, which does hold it", async () => {
    await pushOnce(over)
    expect(read(ADMIN)).toContain("secret-admin-role")
    for (const secret of PRIVATE_VALUES) expect(read(MODELS).includes(secret), secret).toBe(false)
  })

  it("says it did not update models.ts when the engine gives no admin document, and keeps the old one", async () => {
    mkdirSync(join(cwd, "supatype/generated"), { recursive: true })
    writeFileSync(join(cwd, MODELS), "OLD")
    adminFails = true
    await pushOnce(over)
    expect(read(MODELS)).toBe("OLD")
    const said = vi.mocked(console.warn).mock.calls.map((args) => args.join(" ")).join("\n")
    expect(said).toContain("supatype/generated/models.ts was not updated")
  })

  it("writes nothing when the push is refused", async () => {
    engine.refuseAll = true
    engine.refusal = REFUSAL
    enginePush.mockRejectedValue(new Error(REFUSAL))
    await expect(pushOnce(over)).rejects.toThrow()
    expect(existsSync(join(cwd, MODELS))).toBe(false)
  })
})
