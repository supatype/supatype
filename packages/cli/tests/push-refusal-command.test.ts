import { Command } from "commander"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { TargetCall } from "./support/engine-mocks.js"

/**
 * C08: the diff `push` reads first showed no drift, a policy was hand-edited while the person
 * answered "Proceed?", and the push itself came back `security_drift`. The CLI printed the engine's
 * error and exited 1 without the question it asks when the diff shows the same drift.
 */

const targetSchemaPush = vi.hoisted(() => vi.fn<TargetCall<{ overwriteDrift?: boolean }>>())
const askMock = vi.hoisted(() => vi.fn(async () => true))
const interactive = vi.hoisted(() => ({ value: true }))
// The operations the pre-push diff plans; none unless a test says otherwise.
const planned = vi.hoisted(() => ({ operations: [] as Array<{ type: string; description: string; risk: string }> }))

// A linked push writes the generated types; what it writes is not under test here.
vi.mock("../src/type-generation.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/type-generation.js")>()),
  writeGeneratedTypes: async () => [],
}))
vi.mock("../src/config.js", () => ({ loadConfig: () => ({ project: { name: "app" } }), loadSchemaAst: () => ({}) }))
vi.mock("../src/model-versioning.js", () => ({ withPublishing: (ast: unknown) => ast }))
vi.mock("../src/model-hooks.js", () => ({
  validateModelHooks: () => [],
  validateModelValidators: () => [],
  // A cache declaration, so the push has something to deploy to the target after the schema.
  manifestMaps: () => ({ hooks: {}, validators: {}, cache: { post: { enabled: true } }, tables: {} }),
  syncManifestHooks: () => false,
  writeHooksModule: () => null,
}))
vi.mock("../src/hook-upload.js", () => ({ readHookUpload: () => null, adapterEntry: () => null }))
vi.mock("../src/service-role-check.js", () => ({
  checkServiceRoleRoutes: () => ({ warnings: [], missing: [] }),
  serviceRoleProblemLines: () => [],
}))
vi.mock("../src/engine-floor.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/engine-floor.js")>()),
  assertEngineSupportsSchema: () => undefined,
}))
vi.mock("../src/binary-cache.js", () => ({ pinnedVersion: () => undefined }))
vi.mock("../src/preview-config-check.js", () => ({
  modelsWithUnresolvablePreview: () => [],
  unresolvablePreviewMessage: () => "",
  previewPlaceholderWarnings: () => [],
}))
// Partial: modules this loads read project-config's constants as they load.
vi.mock("../src/project-config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/project-config.js")>()),
  hooksPathFromProject: () => "hooks",
  resolveRuntimeProvider: () => "native",
  schemaPathFromProject: () => "schema/index.ts",
  serverBaseUrl: () => undefined,
}))
vi.mock("../src/link.js", () => ({ loadProjectLink: () => ({ projectRef: "app" }) }))
vi.mock("../src/schema-sources.js", () => ({
  buildSchemaSourcesPayload: () => null,
  cacheSchemaSourcesLocally: () => undefined,
}))
// Waiting for the linked server's REST API is rest-ready.test.ts's subject, not this one's.
vi.mock("../src/rest-ready.js", () => ({ waitForRestReady: async () => true }))
// A self-host push sends its hook, validator and cache maps after the schema; the stack takes them.
const hooksDeploy = vi.hoisted(() => ({ fails: false }))
vi.mock("../src/target-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/target-client.js")>()),
  // Only the deploy fails: the check before the schema is answered, so the push gets as far as the deploy.
  targetFetch: async (_baseUrl: string, _apiPrefix: string, opts: { path: string }) => {
    if (hooksDeploy.fails && opts.path.endsWith("/hooks/deploy")) throw new Error("Route not found")
    return {}
  },
}))
vi.mock("../src/resolve-target.js", async (importOriginal) => ({
  // projectRequest and the rest stay real: the hook upload builds its request with them.
  ...(await importOriginal<typeof import("../src/resolve-target.js")>()),
  targetListMigrations: async () => [],
  resolveTarget: () => ({
    mode: "self-host",
    environment: "prod",
    projectRef: "app",
    apiBaseUrl: "https://app.example.test",
    link: null,
  }),
  targetSchemaDiff: async () => ({ operations: planned.operations, reconcile: [] }),
  targetSchemaPush,
  targetSchemaAdopt: vi.fn(),
  requireTargetFeatures: async () => undefined,
  schemaPgSchema: () => "public",
}))
vi.mock("../src/ui/progress.js", () => ({ withSpinner: (_: string, run: () => unknown) => run() }))
vi.mock("../src/ui/interactive.js", () => ({ isInteractive: () => interactive.value }))
vi.mock("../src/ui/confirm.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/ui/confirm.js")>()),
  confirm: askMock,
}))

const { registerPush } = await import("../src/commands/push.js")
const { EngineError } = await import("../src/engine-client.js")
const { TargetApiError } = await import("../src/target-client.js")

const OBJECTS = [{ key: { kind: "policy", schema: "public", parent: "post", name: "post_select" }, recorded: "USING (true)", live: "USING (false)" }]
const DRIFT = { status: "refused", reason: "security_drift", objects: OBJECTS }
const STDERR = "1 object(s) that decide who may read or write were changed outside Supatype"

async function push(...args: string[]): Promise<void> {
  const program = new Command().exitOverride()
  registerPush(program)
  await program.parseAsync(["node", "supatype", "push", ...args])
}

let printed: string[]

beforeEach(() => {
  printed = []
  targetSchemaPush.mockReset()
  askMock.mockClear()
  interactive.value = true
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void printed.push(a.join(" ")))
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void printed.push(a.join(" ")))
  process.exitCode = undefined
  hooksDeploy.fails = false
  planned.operations = []
})
afterEach(() => {
  vi.restoreAllMocks()
  process.exitCode = undefined
})

describe.each([
  ["the engine binary (direct, local)", () => new EngineError(`Engine /push failed (exit 1): Error: ${STDERR}`, "/push", 1, JSON.stringify(DRIFT))],
  ["a server's 409 (linked, self-host)", () => new TargetApiError(STDERR, 409, "security_drift", { ...DRIFT, code: "security_drift" })],
])("C08: a push refused with security_drift from %s", (_label, refusal) => {
  it("shows what drifted and asks; a yes pushes again with overwrite_drift", async () => {
    targetSchemaPush.mockImplementationOnce(async () => {
      throw refusal()
    })
    targetSchemaPush.mockImplementationOnce(async () => ({ status: "applied", message: "Applied 0 operation(s)." }))
    await push()
    expect(askMock).toHaveBeenCalledWith("Put Supatype's definitions back?", expect.anything())
    expect(targetSchemaPush.mock.calls.map((call) => call[2].overwriteDrift)).toEqual([false, true])
    expect(printed.join("\n")).toContain("post.post_select")
    expect(process.exitCode).toBeUndefined()
  })

  it("a no applies nothing more and exits 1, keeping the hand edit", async () => {
    askMock.mockResolvedValueOnce(false)
    targetSchemaPush.mockImplementation(async () => {
      throw refusal()
    })
    await push()
    expect(targetSchemaPush).toHaveBeenCalledTimes(1)
    expect(process.exitCode).toBe(1)
  })

  it("without a terminal it never asks, and names --overwrite-drift", async () => {
    interactive.value = false
    targetSchemaPush.mockImplementation(async () => {
      throw refusal()
    })
    const exit = vi.spyOn(process, "exit").mockImplementation(() => {
      throw new Error("exit")
    })
    await expect(push()).rejects.toThrow("exit")
    expect(exit).toHaveBeenCalledWith(1)
    expect(askMock).not.toHaveBeenCalled()
    expect(printed.join("\n")).toContain("`supatype push --overwrite-drift`")
    expect(printed.join("\n")).toContain("post.post_select")
  })
})

// Review: a push whose step after the schema failed still ended "Pushed to self-host (...)" and the
// API URL, which read as success.
describe("a push whose hook deploy fails after the schema is applied", () => {
  it("ends with a failure summary, not the success line", async () => {
    hooksDeploy.fails = true
    targetSchemaPush.mockImplementation(async () => ({ status: "applied", message: "Applied 1 operation(s)." }))
    await push()
    const text = printed.join("\n")
    expect(text).toContain("Route not found")
    expect(text).not.toContain("Pushed to self-host")
    expect(text).toContain("The push to the self-hosted server (prod) did not finish")
    expect(process.exitCode).toBe(1)
  })
})

// A destructive change refused off a terminal printed "Aborted." and exited 0, so CI read a blocked
// migration as a successful push.
describe("a risky change without a terminal or --yes", () => {
  it("applies nothing and exits 1", async () => {
    interactive.value = false
    planned.operations = [{ type: "drop_column", description: "drop_column post.title", risk: "destructive" }]
    await push()
    expect(targetSchemaPush).not.toHaveBeenCalled()
    expect(askMock).not.toHaveBeenCalled()
    expect(printed).toContain("Aborted.")
    expect(process.exitCode).toBe(1)
  })
})
