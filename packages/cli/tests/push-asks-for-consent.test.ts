import { Command } from "commander"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { TargetCall } from "./support/engine-mocks.js"

/**
 * The engine lists what needs a person's say under `consent`: rows a new required field would fill
 * with a placeholder, a rewrite that locks a large table. A push through a target always sends
 * `force`, having asked first, and it asked only about risky operations. Neither of these is one, so
 * both applied without a question.
 */

const targetSchemaPush = vi.hoisted(() => vi.fn<TargetCall<{ overwriteDrift?: boolean }>>())
const askMock = vi.hoisted(() => vi.fn(async () => true))
const interactive = vi.hoisted(() => ({ value: true }))
// What the pre-push diff says needs consent, beside one safe operation.
const ADD = vi.hoisted(() => ({ type: "add_column", table: "customers", column: "phone", risk: "safe" }))
const planned = vi.hoisted(() => ({ consent: [] as Array<{ key: string; message: string }> }))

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
vi.mock("../src/target-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/target-client.js")>()),
  targetFetch: async () => ({}),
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
  targetSchemaDiff: async () => ({ operations: [ADD], reconcile: [], consent: planned.consent }),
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
const { confirmDeployChanges } = await import("../src/deploy-consent.js")

const FILL = {
  key: "backfill:customers.phone",
  message: "customers.phone is required and has no default: 3 existing rows get ''",
}
const REWRITE = {
  key: "rewrite:items.qty",
  message: "items.qty changes its type from int4 to BIGINT: locks items while it rewrites ~120000 rows",
}
const WIDEN = {
  key: "widen_access:notes.anon.read",
  message: "anon can now read notes: all rows",
}

async function push(...args: string[]): Promise<void> {
  const program = new Command().exitOverride()
  registerPush(program)
  await program.parseAsync(["node", "supatype", "push", ...args])
}

let printed: string[]

beforeEach(() => {
  printed = []
  targetSchemaPush.mockReset()
  targetSchemaPush.mockResolvedValue({ status: "applied", message: "ok" })
  askMock.mockReset()
  askMock.mockResolvedValue(true)
  interactive.value = true
  planned.consent = []
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void printed.push(a.join(" ")))
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void printed.push(a.join(" ")))
  process.exitCode = undefined
})
afterEach(() => {
  vi.restoreAllMocks()
  process.exitCode = undefined
})

describe.each([
  ["rows a new required field fills", FILL],
  ["a rewrite of a large table", REWRITE],
  ["access that widens", WIDEN],
])("push through a target: %s", (_name, item) => {
  it("asks in a terminal, naming it, and a no applies nothing", async () => {
    planned.consent = [item]
    askMock.mockResolvedValue(false)
    await push()
    expect(askMock.mock.calls.join()).toContain(item.message)
    expect(targetSchemaPush).not.toHaveBeenCalled()
  })

  it("applies on a yes", async () => {
    planned.consent = [item]
    await push()
    expect(targetSchemaPush).toHaveBeenCalledTimes(1)
  })

  it("off a terminal refuses, failing the command and naming --yes", async () => {
    planned.consent = [item]
    interactive.value = false
    await push()
    expect(targetSchemaPush).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(1)
    expect(printed.join("\n")).toContain("--yes")
  })

  it("--yes applies it without asking", async () => {
    planned.consent = [item]
    await push("--yes")
    expect(askMock).not.toHaveBeenCalled()
    expect(targetSchemaPush).toHaveBeenCalledTimes(1)
  })
})

describe("push through a target: nothing to consent to", () => {
  it("asks nothing for a safe change", async () => {
    await push()
    expect(askMock).not.toHaveBeenCalled()
    expect(targetSchemaPush).toHaveBeenCalledTimes(1)
  })
})

describe("supatype deploy", () => {
  const DROP = { type: "drop_column", table: "customers", column: "fax", risk: "destructive" as const }

  it.each([
    ["fills rows", { operations: [], consent: [FILL] }, FILL.message],
    ["rewrites a large table", { operations: [], consent: [REWRITE] }, REWRITE.message],
    ["widens access", { operations: [], consent: [WIDEN] }, WIDEN.message],
    ["drops a column", { operations: [DROP] }, "fax"],
  ])("that %s asks in a terminal and stops without one, naming --yes", async (_name, diff, said) => {
    await confirmDeployChanges("/p", diff, "supatype deploy")
    expect(askMock).toHaveBeenCalledTimes(1)
    expect(printed.join("\n")).toContain(said)

    askMock.mockResolvedValue(false)
    await expect(confirmDeployChanges("/p", diff, "supatype deploy")).rejects.toThrow("Nothing was deployed")

    askMock.mockClear()
    interactive.value = false
    await expect(confirmDeployChanges("/p", diff, "supatype deploy --local")).rejects.toThrow("supatype deploy --local --yes")
    expect(askMock).not.toHaveBeenCalled()
  })

  it("names the command that records a possible rename", async () => {
    interactive.value = false
    const renameCandidates = [{ kind: "column" as const, table: "customers", from: "fax", to: "phone" }]
    await expect(confirmDeployChanges("/p", { operations: [DROP], renameCandidates }, "supatype deploy")).rejects.toThrow()
    expect(printed.join("\n")).toContain("supatype rename customers.fax customers.phone")
  })

  it("asks nothing when nothing is risky", async () => {
    interactive.value = false
    await confirmDeployChanges("/p", { operations: [{ ...ADD, risk: "safe" }] }, "supatype deploy")
    expect(askMock).not.toHaveBeenCalled()
  })
})
