import { createServer, type Server } from "node:http"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { recordExit, type ExitRecorder } from "./support/process-exit.js"

/**
 * A push to a linked Cloud project that the control plane answers with 502 printed the failure and
 * left the process exiting 0, so a script or CI job read a failed push as a success. The whole CLI
 * runs here (`run()`, not one command's action) against a control plane that answers 502, and what
 * the process exits with is what is asserted.
 */

const server = vi.hoisted(() => ({ url: "" }))
const terminal = vi.hoisted(() => ({ interactive: false }))

vi.mock("../src/ui/interactive.js", () => ({ isInteractive: () => terminal.interactive }))
// An interactive run draws on a terminal of its own, not the test runner's.
vi.mock("../src/ui/runtime/run-clack-flow.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/ui/runtime/run-clack-flow.js")>()
  const { fakeTty } = await import("./support/fake-tty.js")
  return { ...original, runClackFlow: <T,>(flow: Parameters<typeof original.runClackFlow<T>>[0]) => original.mountFlowOn(flow, fakeTty(120, 40)) }
})

vi.mock("../src/config.js", () => ({ loadConfig: () => ({ project: { name: "app" } }), loadSchemaAst: () => ({}) }))
vi.mock("../src/model-versioning.js", () => ({ withPublishing: (ast: unknown) => ast }))
vi.mock("../src/model-hooks.js", () => ({
  validateModelHooks: () => [],
  validateModelValidators: () => [],
  manifestMaps: () => ({ hooks: {}, validators: {}, cache: {}, tables: {} }),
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
vi.mock("../src/preview-config-check.js", () => ({
  modelsWithUnresolvablePreview: () => [],
  unresolvablePreviewMessage: () => "",
  previewPlaceholderWarnings: () => [],
}))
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
vi.mock("../src/resolve-target.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/resolve-target.js")>()),
  resolveTarget: () => ({
    mode: "cloud",
    environment: "production",
    projectRef: "app",
    apiBaseUrl: server.url,
    apiPrefix: "/api/v1",
    link: null,
  }),
  requireTargetFeatures: async () => undefined,
  schemaPgSchema: () => "public",
}))

const { run } = await import("../src/cli.js")

const BAD_GATEWAY = "Failed to apply migration Caused by: error returned from database: permission denied for schema auth"

let control: Server
let exit: ExitRecorder
let restoreExit: () => void
let printed: string[]
const argv = process.argv

beforeEach(async () => {
  control = createServer((req, res) => {
    res.setHeader("content-type", "application/json")
    if (req.url?.endsWith("/schema/push")) {
      res.statusCode = 502
      res.end(JSON.stringify({ message: BAD_GATEWAY }))
      return
    }
    res.end(JSON.stringify({ data: { operations: [], reconcile: [] } }))
  })
  await new Promise<void>((listening) => control.listen(0, "127.0.0.1", listening))
  const address = control.address()
  if (address === null || typeof address === "string") throw new Error("the stand-in control plane has no port")
  server.url = `http://127.0.0.1:${address.port}`

  ;({ exit, restore: restoreExit } = recordExit())
  printed = []
  vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void printed.push(a.join(" ")))
  vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void printed.push(a.join(" ")))
  process.exitCode = undefined
})

afterEach(async () => {
  restoreExit()
  vi.restoreAllMocks()
  process.argv = argv
  process.exitCode = undefined
  await new Promise<void>((closed) => control.close(() => closed()))
})

describe.each([
  ["without a terminal", false],
  ["in a terminal", true],
])("a push the control plane answers with 502, %s", (_where, interactive) => {
  it("says why and ends non-zero", async () => {
    terminal.interactive = interactive
    process.argv = ["node", "supatype", "push", "--yes"]
    await run()
    const code = exit.mock.calls.length > 0 ? exit.mock.calls[0]?.[0] : process.exitCode
    expect(code).toBe(1)
  })
})
