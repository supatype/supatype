import { describe, expect, it } from "vitest"
import { DEFAULT_STUDIO_ADMIN_ROLES, studioAdminRoles, withAdminRoles } from "../src/studio-admin-roles.js"
import { withPublishing } from "../src/model-versioning.js"
import type { SupatypeProjectConfig } from "../src/project-config.js"
import type { ExtractedSchemaAstV2 } from "@supatype/schema-extract/schema-ast-v2"

const baseConfig: SupatypeProjectConfig = {
  project: { name: "acme" },
  database: { provider: "docker" },
  server: { mode: "dev" },
  app: { mode: "none" },
  versions: { engine: "0", server: "0", postgres: "0", deno: "0" },
}

describe("studioAdminRoles", () => {
  it("returns defaults when admin.roles is omitted", () => {
    expect(studioAdminRoles(baseConfig)).toEqual([...DEFAULT_STUDIO_ADMIN_ROLES])
  })

  it("uses admin.roles from config when set", () => {
    const roles = studioAdminRoles({ ...baseConfig, admin: { roles: ["custom_admin"] } })
    expect(roles).toEqual(["custom_admin"])
  })

  it("merges adminRoles into engine admin JSON", () => {
    const merged = withAdminRoles({ models: [] }, { ...baseConfig, admin: { roles: ["ops"] } })
    expect(merged).toEqual({ models: [], adminRoles: ["ops"], projectName: "acme" })
  })
})

describe("the project's own name", () => {
  it("is written into the admin config so Studio can show the real name, not a branding label", () => {
    const merged = withAdminRoles({ models: [] }, { ...baseConfig, project: { name: "acme" } })
    expect(merged["projectName"]).toBe("acme")
  })
})

describe("where the project says its models render", () => {
  const livePreview = {
    Post: { url: "https://example.com", urlPattern: "https://example.com/preview/{slug}" },
  }

  it("carries livePreview through to the admin config Studio reads", () => {
    // Studio cannot derive this from the schema: it is a fact about a deployment, not a shape. It
    // reaches Studio only if this merge puts it in the file.
    const merged = withAdminRoles({ models: [] }, { ...baseConfig, admin: { livePreview } })
    expect(merged["livePreview"]).toEqual(livePreview)
  })

  it("says nothing at all when the project has not configured it", () => {
    // Absent, not empty. Studio treats an absent entry as "this project has not said", which is
    // what makes it ask for the setting instead of offering a share link that opens nowhere. An
    // empty object would read as "configured, with no models".
    const merged = withAdminRoles({ models: [] }, baseConfig)
    expect(merged).not.toHaveProperty("livePreview")

    const empty = withAdminRoles({ models: [] }, { ...baseConfig, admin: { livePreview: {} } })
    expect(empty).not.toHaveProperty("livePreview")
  })

  it("keeps the roles alongside it, since one merge writes both", () => {
    const merged = withAdminRoles(
      { models: [] },
      { ...baseConfig, admin: { roles: ["ops"], livePreview } },
    )
    expect(merged).toEqual({ models: [], adminRoles: ["ops"], projectName: "acme", livePreview })
  })
})

describe("the settings a push sends beside the schema", () => {
  const AST: ExtractedSchemaAstV2 = { astVersion: 2, models: [] }
  const livePreview = { Page: { urlPattern: "https://example.com/{slug}" } }

  it("carries the same Studio settings the file gets, so the stored copy matches it", () => {
    // The API server serves Studio the admin config a push stored. Settings that reach only the
    // file never reach Studio, which then asks for a livePreview the project already set.
    const config = { ...baseConfig, admin: { roles: ["ops"], livePreview } }
    const ast = withPublishing(AST, config)
    expect(ast.studio).toEqual({ adminRoles: ["ops"], projectName: "acme", livePreview })
    const { models: _models, ...fileSettings } = withAdminRoles({ models: [] }, config)
    expect(ast.studio).toEqual(fileSettings)
  })

  it("leaves the schema itself untouched", () => {
    const { studio: _studio, ...rest } = withPublishing(AST, baseConfig)
    expect(rest).toEqual(AST)
  })
})
