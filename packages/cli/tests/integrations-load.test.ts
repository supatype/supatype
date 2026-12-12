import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { compileIntegrations } from "../src/integrations/compile.js"
import {
  integrationsDir,
  IntegrationLoadError,
  listIntegrationFolders,
  loadIntegrations,
  type DefinitionImporter,
} from "../src/integrations/load.js"

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "supatype-integrations-"))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function writeDefinition(folder: string, source: string, base = "integrations"): void {
  mkdirSync(join(root, base, folder), { recursive: true })
  writeFileSync(join(root, base, folder, "index.ts"), source)
}

/** What a definition module prints: its default export as JSON. */
const printing =
  (byFolder: Record<string, unknown>): DefinitionImporter =>
  (entryFile) => {
    const folder = entryFile.replace(/\\/g, "/").split("/").at(-2) ?? ""
    return { stdout: JSON.stringify(byFolder[folder]), stderr: "", exitCode: 0 }
  }

describe("listIntegrationFolders", () => {
  it("lists folders with an index.ts, leaving out _ and dot folders and loose files", () => {
    writeDefinition("alpha", "")
    writeDefinition("beta", "")
    writeDefinition("_shared", "")
    writeDefinition(".cache", "")
    mkdirSync(join(root, "integrations", "empty"))
    writeFileSync(join(root, "integrations", "notes.md"), "")
    expect(listIntegrationFolders(join(root, "integrations"))).toEqual(["alpha", "beta"])
  })

  it("finds nothing when the folder is missing", () => {
    expect(listIntegrationFolders(join(root, "integrations"))).toEqual([])
    expect(loadIntegrations(root)).toEqual([])
  })
})

describe("integrationsDir", () => {
  it("is ./integrations unless the config names another folder", () => {
    expect(integrationsDir(root)).toBe(join(root, "integrations"))
    expect(integrationsDir(root, { integrations: { path: "./partners" } })).toBe(join(root, "partners"))
  })
})

describe("loadIntegrations", () => {
  it("returns each definition by folder, in name order", () => {
    writeDefinition("beta", "")
    writeDefinition("alpha", "")
    const loaded = loadIntegrations(root, {}, printing({ alpha: { name: "alpha" }, beta: { name: "beta" } }))
    expect(loaded.map((def) => def.name)).toEqual(["alpha", "beta"])
  })

  it("reads the folder the config names", () => {
    writeDefinition("alpha", "", "partners")
    const loaded = loadIntegrations(root, { integrations: { path: "partners" } }, printing({ alpha: { name: "alpha" } }))
    expect(loaded).toHaveLength(1)
  })

  it("refuses a name that is not the folder's", () => {
    writeDefinition("alpha", "")
    expect(() => loadIntegrations(root, {}, printing({ alpha: { name: "other" } }))).toThrow(
      'integrations/alpha/index.ts: name is "other" but the folder is "alpha"; they must match',
    )
  })

  it("refuses a module that exports no object, naming the folder", () => {
    writeDefinition("alpha", "")
    expect(() => loadIntegrations(root, {}, printing({ alpha: "nope" }))).toThrow(IntegrationLoadError)
    expect(() => loadIntegrations(root, {}, printing({ alpha: "nope" }))).toThrow("integrations/alpha/index.ts must export default defineIntegration")
  })

  it("reports what a module that fails to run printed", () => {
    writeDefinition("alpha", "")
    const failing: DefinitionImporter = () => ({ stdout: "", stderr: "SyntaxError: unexpected token", exitCode: 1 })
    expect(() => loadIntegrations(root, {}, failing)).toThrow("integrations/alpha/index.ts failed to load:\nSyntaxError: unexpected token")
  })

  it("runs a real definition file and compiles it", () => {
    writeDefinition(
      "partner",
      [
        'const env = (name: string) => `env(${name})` as const',
        "export default {",
        '  name: "partner",',
        '  events: { signature: { style: "hmac-base64", header: "X-Sig", secret: env("PARTNER_SECRET") }, id: { header: "X-Id" }, topic: { header: "X-Topic" } },',
        "}",
        "",
      ].join("\n"),
    )
    const compiled = compileIntegrations(loadIntegrations(root))
    expect(compiled["partner"]?.events?.signature.secret).toEqual({ env: ["PARTNER_SECRET"] })
  })
})
