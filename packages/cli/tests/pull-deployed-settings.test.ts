import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import ts from "typescript"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { AskProject } from "../src/deployed-ask.js"
import { settingsFileToPull } from "../src/deployed-settings.js"
import { filesThatDiffer, writePulled } from "../src/pull-deployed.js"
import { TargetApiError } from "../src/target-client.js"

let dir = ""
let configPath = ""

const CONFIG = `import { defineConfig } from "@supatype/cli"

export default defineConfig({
  // keep this
  project: { name: "acme" },
  server: { mode: "dev" },
  mcp: {
    app: {
      // existing comment
      name: "Local",
      enabled: false,
    },
  },
  realtime: { channels: "open" },
})
`

function askWith(answer: unknown): AskProject {
  return async () => answer
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "supatype-pull-settings-"))
  configPath = join(dir, "supatype.config.ts")
  writeFileSync(configPath, CONFIG, "utf8")
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

function validTypeScript(text: string): void {
  const out = ts.transpileModule(text, { reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.ESNext } })
  expect(out.diagnostics?.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")) ?? []).toEqual([])
}

describe("pull --deployed settings into supatype.config.ts", () => {
  const answer = {
    settings: {
      appMcp: { enabled: true, name: "Deployed" },
      publishing: { draftVisibility: ["admin", "developer"] },
      realtime: { channels: "declared", recheckSeconds: 45 },
    },
    sources: {},
  }

  it("refuses a differing local config under N2 and writes it with force", async () => {
    const file = await settingsFileToPull(askWith(answer), configPath)
    expect(file).toBeDefined()
    if (file === undefined) return
    expect(filesThatDiffer([file]).map((entry) => entry.conflicting)).toEqual([
      ["mcp.app.enabled", "mcp.app.name", "realtime.channels"],
    ])
    expect(readFileSync(configPath, "utf8")).toBe(CONFIG)
    expect(writePulled([file]).length).toBe(1)
    const text = readFileSync(configPath, "utf8")
    validTypeScript(text)
    expect(text).toContain("// keep this\n  project: { name: \"acme\" },")
    expect(text).toContain("// existing comment\n      name: \"Deployed\",\n      enabled: true,")
    expect(text).toContain('publishing: {\n    draft_visibility: ["admin", "developer"],\n  },')
    expect(text).toContain('realtime: { channels: "declared", recheckSeconds: 45 },')
  })

  it("writes into a config with no settings blocks without a conflict", async () => {
    const plain = `export default {\n  // keep\n  project: { name: "acme" },\n}\n`
    writeFileSync(configPath, plain, "utf8")
    const file = await settingsFileToPull(askWith(answer), configPath)
    expect(file).toBeDefined()
    if (file === undefined) return
    expect(filesThatDiffer([file])).toEqual([])
    writePulled([file])
    const text = readFileSync(configPath, "utf8")
    validTypeScript(text)
    expect(text).toContain("// keep")
    expect(text).toContain('mcp: {\n    app: {\n      enabled: true,')
  })

  it("writes nothing when the route is absent, the settings are empty, or values match", async () => {
    const absent: AskProject = async () => {
      throw new TargetApiError("not found", 404)
    }
    expect(await settingsFileToPull(absent, configPath)).toBeUndefined()
    expect(await settingsFileToPull(askWith({ settings: {} }), configPath)).toBeUndefined()
    const same = { appMcp: { enabled: false, name: "Local" }, realtime: { channels: "open" } }
    expect(await settingsFileToPull(askWith(same), configPath)).toBeUndefined()
  })

  it("pulls the sites that may frame the hosted one, and finds a config that already lists them unchanged", async () => {
    const deployed = { settings: { site: { frameAncestors: ["https://partner.example.com"] } } }
    const file = await settingsFileToPull(askWith(deployed), configPath)
    expect(file).toBeDefined()
    if (file === undefined) return
    writePulled([file])
    const text = readFileSync(configPath, "utf8")
    validTypeScript(text)
    expect(text).toMatch(/site: \{\s*frameAncestors: \["https:\/\/partner\.example\.com"\]/)
    expect(await settingsFileToPull(askWith(deployed), configPath)).toBeUndefined()
  })

  it("refuses invalid values from Cloud", async () => {
    await expect(settingsFileToPull(askWith({ appMcp: { enabled: "yes" } }), configPath)).rejects.toThrow("mcp.app.enabled")
    await expect(settingsFileToPull(askWith({ realtime: { channels: "strict" } }), configPath)).rejects.toThrow("realtime.channels")
  })
})
