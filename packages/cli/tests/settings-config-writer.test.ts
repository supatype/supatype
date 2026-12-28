import ts from "typescript"
import { describe, expect, it } from "vitest"
import { configSettingsConflicts, renderConfigSettings } from "../src/app-config.js"
import { parseDeployedSettings, settingsConfigEdits } from "../src/environment-settings.js"

const CONFIG = `import { defineConfig } from "@supatype/cli"

export default defineConfig({
  // Project name comment
  project: { name: "acme" },
  server: { mode: "dev" },
  // The app block stays here
  mcp: {
    app: {
      // Keep this comment
      name: "Old",
      enabled: false,
    },
  },
  realtime: { channels: "open" },
  // Keep email
  email: { provider: "console" },
})
`

const DEPLOYED = {
  settings: {
    appMcp: {
      enabled: true,
      name: "New",
      instructions: "Help users.",
      dynamicRegistration: false,
      limits: { perUserInFlight: 2, perProjectInFlight: 4 },
    },
    publishing: {
      draftVisibility: ["admin", "editor"],
      previewDefaultTtl: 120,
      previewMaxRecordTtl: 3600,
      previewAllowProjectScope: false,
    },
    realtime: { channels: "declared", recheckSeconds: 60 },
  },
  sources: {},
}

function validTypeScript(text: string): void {
  const out = ts.transpileModule(text, { reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.ESNext } })
  expect(out.diagnostics?.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")) ?? []).toEqual([])
}

describe("the settings config writer", () => {
  it("writes deployed settings while keeping comments, formatting and other keys", () => {
    const edits = settingsConfigEdits(parseDeployedSettings(DEPLOYED, "test"))
    const text = renderConfigSettings(CONFIG, edits)
    validTypeScript(text)
    expect(text).toContain("// Project name comment\n  project: { name: \"acme\" },")
    expect(text).toContain("// The app block stays here\n  mcp: {")
    expect(text).toContain("      // Keep this comment\n      name: \"New\",\n      enabled: true,")
    expect(text).toContain('realtime: { channels: "declared", recheckSeconds: 60 },')
    expect(text).toContain("// Keep email\n  email: { provider: \"console\" },")
    expect(text).toContain('instructions: "Help users.",')
    expect(text).toContain("limits: {")
    expect(text).toContain("perUserInFlight: 2,")
    expect(text).toContain('draft_visibility: ["admin", "editor"],')
    expect(text).toContain("default_ttl: 120,")
    expect(text).toContain("allow_project_scope: false,")
  })

  it("writes deployed rich text settings under admin.richText", () => {
    const parsed = parseDeployedSettings({ richText: { imageBucket: "media", embeds: ["youtube"], imageHosts: ["images.unsplash.com"] } }, "test")
    const text = renderConfigSettings(CONFIG, settingsConfigEdits(parsed))
    validTypeScript(text)
    expect(text).toContain('imageBucket: "media"')
    expect(text).toContain('embeds: ["youtube"]')
    expect(text).toContain('imageHosts: ["images.unsplash.com"]')
    expect(text).toMatch(/admin: \{\s*richText: \{/)
  })

  it("writes the sites that may frame the hosted one, an empty list included", () => {
    const text = renderConfigSettings(CONFIG, settingsConfigEdits(parseDeployedSettings({ site: { frameAncestors: ["https://partner.example.com"] } }, "test")))
    validTypeScript(text)
    expect(text).toMatch(/site: \{\s*frameAncestors: \["https:\/\/partner\.example\.com"\]/)
    const emptied = renderConfigSettings(text, settingsConfigEdits(parseDeployedSettings({ site: { frameAncestors: [] } }, "test")))
    validTypeScript(emptied)
    expect(emptied).toMatch(/site: \{\s*frameAncestors: \[\]/)
  })

  it("refuses a deployed frame ancestor that is not an origin", () => {
    expect(() => parseDeployedSettings({ site: { frameAncestors: ["https://a;b"] } }, "test")).toThrow("site.frameAncestors")
    expect(() => parseDeployedSettings({ site: { colour: "red" } }, "test")).toThrow("site.colour")
  })

  it("refuses a deployed rich text value of the wrong shape", () => {
    expect(() => parseDeployedSettings({ richText: { embeds: ["flickr"] } }, "test")).toThrow("admin.richText.embeds")
    expect(() => parseDeployedSettings({ richText: { imageBucket: "" } }, "test")).toThrow("admin.richText.imageBucket")
    expect(() => parseDeployedSettings({ richText: { imageHosts: "a.com" } }, "test")).toThrow("admin.richText.imageHosts")
    expect(() => parseDeployedSettings({ richText: { colour: "red" } }, "test")).toThrow("richText.colour")
  })

  it("adds missing blocks without touching the rest of the file", () => {
    const minimal = `export default {\n  // keep me\n  project: { name: "acme" },\n}\n`
    const parsed = parseDeployedSettings({ appMcp: { enabled: true }, publishing: { draftVisibility: [] } }, "test")
    const text = renderConfigSettings(minimal, settingsConfigEdits(parsed))
    validTypeScript(text)
    expect(text).toContain("// keep me\n  project: { name: \"acme\" },")
    expect(text).toContain('mcp: {\n    app: {\n      enabled: true,\n    },\n  },')
    expect(text).toContain('publishing: {\n    draft_visibility: [],\n  },')
  })

  it("finds settings the local file declares with other values", () => {
    const parsed = parseDeployedSettings(DEPLOYED, "test")
    const conflicts = configSettingsConflicts(CONFIG, settingsConfigEdits(parsed))
    expect(conflicts).toEqual(["mcp.app.enabled", "mcp.app.name", "realtime.channels"])
  })

  it("refuses invalid deployed setting values before writing", () => {
    expect(() => parseDeployedSettings({ appMcp: { enabled: "yes" } }, "settings")).toThrow("mcp.app.enabled must be true or false")
    expect(() => parseDeployedSettings({ publishing: { previewDefaultTtl: 0 } }, "settings")).toThrow("publishing.preview.default_ttl")
    expect(() => parseDeployedSettings({ realtime: { recheckSeconds: 0 } }, "settings")).toThrow("realtime.recheckSeconds")
  })
})
