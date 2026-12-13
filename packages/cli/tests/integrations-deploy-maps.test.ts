import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { buildIntegrationMaps, compiledIntegrationsOrWarn, integrationProblemLines, projectIntegrationSecretNames } from "../src/integrations/deploy-maps.js"
import type { DefinitionImporter } from "../src/integrations/load.js"
import { assertPushPreflight } from "../src/commands/push.js"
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

const SHOP = {
  name: "shop",
  events: { signature: { style: "hmac-base64", header: "x-sig", secret: "env(SHOP_SECRET)" }, id: { header: "x-id" }, topic: { header: "x-topic" } },
}

const printing =
  (byFolder: Record<string, unknown>): DefinitionImporter =>
  (entryFile) => ({ stdout: JSON.stringify(byFolder[entryFile.replace(/\\/g, "/").split("/").at(-2) ?? ""]), stderr: "", exitCode: 0 })

const FIELDS = {
  id: { kind: "uuid", primaryKey: true },
  shop: { kind: "text" },
  external_id: { kind: "text" },
  title: { kind: "text" },
  updated: { kind: "datetime" },
}
const SOURCE = {
  integration: "shop",
  id: "id",
  columns: { id: "external_id", tenant: "shop", version: "updated" },
  save: ["products/update"],
  remove: ["products/delete"],
  map: { title: "title" },
}
const INDEX = { name: "product_source_key", fields: ["shop", "external_id"], unique: true, using: "btree" }

function astWith(source: unknown, indexes: unknown[] = [INDEX]): unknown {
  return {
    models: [{ name: "Product", fields: FIELDS, options: {}, annotations: { db: { tableName: "product", indexes }, platform: { access: {}, source } } }],
  }
}

describe("buildIntegrationMaps", () => {
  it("is empty for a project with no definitions and no source", () => {
    const { maps, warnings } = buildIntegrationMaps(project([]), projectConfig(), { models: [] })
    expect({ integrations: maps.integrations, sources: maps.sources, erasure: maps.erasure, warnings }).toEqual({ integrations: {}, sources: {}, erasure: {}, warnings: [] })
  })

  it("compiles the definitions, reads the schema's source and returns every manifest map with them", () => {
    const { maps } = buildIntegrationMaps(project(["shop"]), projectConfig(), astWith(SOURCE), printing({ shop: SHOP }))
    expect(Object.keys(maps.integrations)).toEqual(["shop"])
    expect(maps.integrations["shop"]?.events?.signature.secret).toEqual({ env: ["SHOP_SECRET"] })
    expect(maps.sources["product"]).toMatchObject({ model: "Product", integration: "shop" })
    expect(maps.erasure).toEqual({})
  })

  it("refuses a source that names an integration the project does not define, naming it", () => {
    expect(() => buildIntegrationMaps(project([]), projectConfig(), astWith(SOURCE))).toThrowError(/integration "shop"/)
  })

  it("refuses a synced model without the unique index its upsert needs", () => {
    expect(() => buildIntegrationMaps(project(["shop"]), projectConfig(), astWith(SOURCE, []), printing({ shop: SHOP }))).toThrowError(/unique index/)
  })

  it("refuses a definition that does not compile, naming the setting", () => {
    const literal = { ...SHOP, events: { ...SHOP.events, signature: { style: "hmac-base64", header: "x-sig", secret: "plain-text" } } }
    expect(() => buildIntegrationMaps(project(["shop"]), projectConfig(), { models: [] }, printing({ shop: literal }))).toThrowError(/events\.signature\.secret/)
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
    const cwd = project(["shop"])
    writeFileSync(join(cwd, "integrations", "shop", "index.ts"), "throw new Error('broken')\n")
    expect(projectIntegrationSecretNames(cwd, projectConfig(), (message) => said.push(message))).toEqual([])
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/integrations could not be read/)
  })

  it("returns undefined for the manifest when the definitions cannot be read, so the old ones stay", () => {
    const cwd = project(["shop"])
    writeFileSync(join(cwd, "integrations", "shop", "index.ts"), "throw new Error('broken')\n")
    expect(compiledIntegrationsOrWarn(cwd, projectConfig(), () => undefined)).toBeUndefined()
  })
})

describe("the push preflight for integrations", () => {
  function preflight(cwd: string, ast: unknown): string[] {
    const stopped: string[] = []
    const fail = ((message: string, hints: string[]) => {
      stopped.push(message, ...hints)
      throw new Error("stopped")
    }) as Parameters<typeof assertPushPreflight>[3]
    try {
      assertPushPreflight(cwd, projectConfig(), ast as Parameters<typeof assertPushPreflight>[2], fail)
    } catch (err) {
      if (!(err instanceof Error) || err.message !== "stopped") throw err
    }
    return stopped
  }

  it("stops a push whose model is fed by an integration the project does not define", () => {
    const stopped = preflight(project([]), astWith(SOURCE))
    expect(stopped[0]).toBe("The project's integrations are not valid.")
    expect(stopped.join("\n")).toMatch(/integration "shop"/)
  })

  it("lets a project with no integrations through", () => {
    expect(preflight(project([]), { models: [] })).toEqual([])
  })
})
