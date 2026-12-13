import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { buildIntegrationMaps, compiledIntegrationsOrWarn, integrationProblemLines, nativeIntegrationServerEnv, projectIntegrationSecretNames } from "../src/integrations/deploy-maps.js"
import type { DefinitionImporter } from "../src/integrations/load.js"
import { assertPushPreflight } from "../src/commands/push.js"
import type { ExtractedSchemaAstV2, FieldAstV2 } from "@supatype/schema-extract/schema-ast-v2"
import { projectConfig } from "./support/project-config.js"

/**
 * What a push sends for generic integrations is built in one place: the project's compiled
 * definitions, the schema's sources and erasure columns, then the checks of the two against each
 * other. A bad definition or source is refused with its message; a project with none sends empty maps.
 */
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function project(folders: readonly string[]): string {
  const cwd = mkdtempSync(join(tmpdir(), "supatype-deploy-maps-"))
  dirs.push(cwd)
  for (const folder of folders) {
    mkdirSync(join(cwd, "integrations", folder), { recursive: true })
    writeFileSync(join(cwd, "integrations", folder, "index.ts"), "")
  }
  return cwd
}

const ACME = {
  name: "acme",
  events: { signature: { style: "hmac-base64", header: "x-sig", secret: "env(ACME_SECRET)" }, id: { header: "x-id" }, topic: { header: "x-topic" } },
}

const printing =
  (byFolder: Record<string, unknown>): DefinitionImporter =>
  (entryFile) => ({ stdout: JSON.stringify(byFolder[entryFile.replace(/\\/g, "/").split("/").at(-2) ?? ""]), stderr: "", exitCode: 0 })

const FIELDS: Record<string, FieldAstV2> = {
  id: { kind: "uuid", primaryKey: true },
  tenant_id: { kind: "text" },
  external_id: { kind: "text" },
  title: { kind: "text" },
  updated: { kind: "datetime" },
}
const SOURCE: Record<string, unknown> = {
  integration: "acme",
  id: "id",
  columns: { id: "external_id", tenant: "tenant_id", version: "updated" },
  save: ["items/update"],
  remove: ["items/delete"],
  map: { title: "title" },
  refetch: { request: { method: "GET", path: "/items/{id}" }, at: "item" },
}
const INDEX = { name: "item_source_key", fields: ["tenant_id", "external_id"], unique: true, using: "btree" }

function astWith(source: Record<string, unknown>, indexes: unknown[] = [INDEX]): ExtractedSchemaAstV2 {
  return {
    astVersion: 2,
    models: [{ name: "Item", fields: FIELDS, options: {}, annotations: { db: { tableName: "item", indexes }, platform: { access: {}, source } } }],
  }
}

describe("buildIntegrationMaps", () => {
  it("is empty for a project with no definitions and no source", () => {
    const { maps, warnings } = buildIntegrationMaps(project([]), projectConfig(), { models: [] })
    expect({ integrations: maps.integrations, sources: maps.sources, erasure: maps.erasure, warnings }).toEqual({ integrations: {}, sources: {}, erasure: {}, warnings: [] })
  })

  it("compiles the definitions, reads the schema's source and returns every manifest map with them", () => {
    const { maps } = buildIntegrationMaps(project(["acme"]), projectConfig(), astWith(SOURCE), printing({ acme: ACME }))
    expect(Object.keys(maps.integrations)).toEqual(["acme"])
    expect(maps.integrations["acme"]?.events?.signature.secret).toEqual({ env: ["ACME_SECRET"] })
    expect(maps.sources["item"]).toMatchObject({ model: "Item", integration: "acme" })
    expect(maps.erasure).toEqual({})
  })

  it("refuses a source that names an integration the project does not define, naming it", () => {
    expect(() => buildIntegrationMaps(project([]), projectConfig(), astWith(SOURCE))).toThrowError(/integration "acme"/)
  })

  it("refuses a synced model without the unique index its upsert needs", () => {
    expect(() => buildIntegrationMaps(project(["acme"]), projectConfig(), astWith(SOURCE, []), printing({ acme: ACME }))).toThrowError(/unique index/)
  })

  it("refuses a definition that does not compile, naming the setting", () => {
    const literal = { ...ACME, events: { ...ACME.events, signature: { style: "hmac-base64", header: "x-sig", secret: "plain-text" } } }
    expect(() => buildIntegrationMaps(project(["acme"]), projectConfig(), { models: [] }, printing({ acme: literal }))).toThrowError(/events\.signature\.secret/)
  })
})

describe("integrationProblemLines", () => {
  it("gives one line per check failure, and nothing for an error that is not the project's", () => {
    try {
      buildIntegrationMaps(project([]), projectConfig(), astWith(SOURCE))
    } catch (err) {
      expect(integrationProblemLines(err)?.length).toBeGreaterThan(0)
    }
    expect(integrationProblemLines(new Error("disk full"))).toBeUndefined()
  })
})

describe("the manifest and the server's environment", () => {
  it("says once that a definition could not be read, and contributes no name", () => {
    const said: string[] = []
    const cwd = project(["acme"])
    writeFileSync(join(cwd, "integrations", "acme", "index.ts"), "throw new Error('broken')\n")
    expect(projectIntegrationSecretNames(cwd, projectConfig(), (message) => said.push(message))).toEqual([])
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/integrations could not be read/)
  })

  it("returns undefined for the manifest when the definitions cannot be read, so the old ones stay", () => {
    const cwd = project(["acme"])
    writeFileSync(join(cwd, "integrations", "acme", "index.ts"), "throw new Error('broken')\n")
    expect(compiledIntegrationsOrWarn(cwd, projectConfig(), () => undefined)).toBeUndefined()
  })
})

describe("the site rebuild webhook's URL variable", () => {
  const config = projectConfig({ build: { rebuild: { target: { kind: "webhook", url: "env(SITE_BUILD_HOOK)", secret: "env(SITE_HOOK_SECRET)" } } } })

  it("is passed to the server with the signing secret, for compose and for native dev", () => {
    const cwd = project([])
    expect(projectIntegrationSecretNames(cwd, config, () => undefined)).toEqual(["SITE_BUILD_HOOK", "SITE_HOOK_SECRET"])
    const env = nativeIntegrationServerEnv(cwd, config, { SITE_BUILD_HOOK: "https://api.netlify.com/build_hooks/x", SITE_HOOK_SECRET: "whsec_x" }, () => undefined)
    expect(env).toEqual({ SUPATYPE_INTEGRATION_SITE_BUILD_HOOK: "https://api.netlify.com/build_hooks/x", SUPATYPE_INTEGRATION_SITE_HOOK_SECRET: "whsec_x" })
  })

  it("warns, by name only, when native dev has no value for it", () => {
    const said: string[] = []
    nativeIntegrationServerEnv(project([]), config, { SITE_HOOK_SECRET: "whsec_x" }, (message) => said.push(message))
    expect(said).toEqual(["SITE_BUILD_HOOK is not set; the site rebuild target will not be reached"])
  })
})

describe("the push preflight for integrations", () => {
  function preflight(cwd: string, ast: ExtractedSchemaAstV2): string[] {
    const stopped: string[] = []
    const fail = ((message: string, hints: string[]) => {
      stopped.push(message, ...hints)
      throw new Error("stopped")
    }) as Parameters<typeof assertPushPreflight>[3]
    try {
      assertPushPreflight(cwd, projectConfig(), ast, fail)
    } catch (err) {
      if (!(err instanceof Error) || err.message !== "stopped") throw err
    }
    return stopped
  }

  it("stops a push whose model is fed by an integration the project does not define", () => {
    const stopped = preflight(project([]), astWith(SOURCE))
    expect(stopped[0]).toBe("The project's integrations are not valid.")
    expect(stopped.join("\n")).toMatch(/integration "acme"/)
  })

  it("lets a project with no integrations through", () => {
    expect(preflight(project([]), { astVersion: 2, models: [] })).toEqual([])
  })
})
