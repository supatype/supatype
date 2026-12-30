import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { projectConfig } from "./support/project-config.js"

/**
 * `supatype deploy` sent `force` without reading what it would do, so a dropped column or access
 * opened to everyone was deployed unasked. It now reads the diff first and stops without `--yes`.
 */
const steps = vi.hoisted(() => [] as string[])
const consent = vi.hoisted(() => ({ items: [] as Array<{ key: string; message: string }> }))
const target = vi.hoisted(() => ({ mode: "cloud", environment: "production", projectRef: "demo", apiBaseUrl: "https://api.example.test", apiPrefix: "/api/v1", token: "t", link: null }) as const)

vi.mock("../src/resolve-target.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/resolve-target.js")>()),
  resolveTarget: () => target,
  schemaPgSchema: () => "public",
  targetListMigrations: async () => [],
  targetSchemaDiff: async () => ({ operations: [], consent: consent.items }),
  targetSchemaPush: async (_target: unknown, _ast: unknown, opts: { force?: boolean }) => {
    steps.push(`schema force=${String(opts.force)}`)
    return { message: "Migration applied." }
  },
}))
vi.mock("../src/settings-push.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/settings-push.js")>()),
  pushSettingsConfig: async () => {
    steps.push("settings")
    return false
  },
}))
vi.mock("../src/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/config.js")>()),
  loadConfig: () => projectConfig(),
  loadSchemaAst: () => ({ models: [] }),
}))
vi.mock("../src/commands/push.js", () => ({
  checkHooksBeforeSchema: async () => undefined,
  runPostApplySteps: async () => false,
}))
vi.mock("../src/ui/interactive.js", () => ({ isInteractive: () => false }))

const { deploySchemaToLinkedProject } = await import("../src/commands/cloud.js")

let cwd = ""

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "supatype-deploy-consent-"))
  mkdirSync(join(cwd, "schema"))
  writeFileSync(join(cwd, "schema", "index.ts"), "export {}")
  consent.items = [{ key: "widen_access:notes.anon.read", message: "anon can now read notes: all rows" }]
  vi.spyOn(console, "log").mockImplementation(() => undefined)
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  vi.spyOn(console, "warn").mockImplementation(() => undefined)
})

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true })
  steps.length = 0
  vi.restoreAllMocks()
})

it("stops with nothing sent, not even the settings, when a change needs a yes", async () => {
  await expect(deploySchemaToLinkedProject(cwd, "production")).rejects.toThrow("supatype deploy --yes")
  expect(steps).toEqual([])
})

it("--yes deploys it", async () => {
  await deploySchemaToLinkedProject(cwd, "production", { yes: true })
  expect(steps).toEqual(["settings", "schema force=true"])
})

it("a deploy with nothing risky needs no flag", async () => {
  consent.items = []
  await deploySchemaToLinkedProject(cwd, "production")
  expect(steps).toEqual(["settings", "schema force=true"])
})
