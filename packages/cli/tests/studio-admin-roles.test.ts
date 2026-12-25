import { describe, expect, it } from "vitest"
import { DEFAULT_STUDIO_ADMIN_ROLES, studioAdminRoles, withAdminRoles } from "../src/studio-admin-roles.js"
import { normalizeRichText } from "../src/environment-settings.js"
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

describe("the block patterns the project declares", () => {
  const patterns = [{ name: "landing", label: "Landing", blocks: [{ type: "hero", data: { heading: "Hi" } }] }]

  it("carries them through to the admin config Studio reads", () => {
    const merged = withAdminRoles({ models: [] }, { ...baseConfig, admin: { patterns } })
    expect(merged["patterns"]).toEqual(patterns)
  })

  it("says nothing when there are none, or an empty list", () => {
    expect(withAdminRoles({ models: [] }, baseConfig)).not.toHaveProperty("patterns")
    expect(withAdminRoles({ models: [] }, { ...baseConfig, admin: { patterns: [] } })).not.toHaveProperty("patterns")
  })
})

describe("the project's own name", () => {
  it("is written into the admin config so Studio can show the real name, not a branding label", () => {
    const merged = withAdminRoles({ models: [] }, { ...baseConfig, project: { name: "acme" } })
    expect(merged["projectName"]).toBe("acme")
  })
})

describe("the rich text image bucket", () => {
  it("is written into the admin config Studio reads", () => {
    const merged = withAdminRoles({ models: [] }, { ...baseConfig, admin: { richText: { imageBucket: "media" } } })
    expect(merged["richText"]).toEqual({ imageBucket: "media" })
  })

  it("is left out when the project names none or names an empty one", () => {
    expect(withAdminRoles({ models: [] }, baseConfig)).not.toHaveProperty("richText")
    const blank = withAdminRoles({ models: [] }, { ...baseConfig, admin: { richText: { imageBucket: "  " } } })
    expect(blank).not.toHaveProperty("richText")
  })

  it("carries the allowed embed providers, keeping an empty list, which allows none", () => {
    const only = withAdminRoles({ models: [] }, { ...baseConfig, admin: { richText: { embeds: ["vimeo", "vimeo"] } } })
    expect(only["richText"]).toEqual({ embeds: ["vimeo"] })
    const none = withAdminRoles({ models: [] }, { ...baseConfig, admin: { richText: { embeds: [] } } })
    expect(none["richText"]).toEqual({ embeds: [] })
  })

  it("leaves out an embed provider the editor does not know", () => {
    const embeds: string[] = ["vimeo", "flickr"]
    expect(normalizeRichText({ embeds })).toEqual({ embeds: ["vimeo"] })
  })

  it("carries the image hosts in lower case without blanks or repeats, and leaves out an empty list", () => {
    const hosts = withAdminRoles({ models: [] }, { ...baseConfig, admin: { richText: { imageHosts: ["Images.Unsplash.com ", "images.unsplash.com", " "] } } })
    expect(hosts["richText"]).toEqual({ imageHosts: ["images.unsplash.com"] })
    expect(withAdminRoles({ models: [] }, { ...baseConfig, admin: { richText: { imageHosts: [] } } })).not.toHaveProperty("richText")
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

  it("carries the locale prefix rule through, in each of its shapes", () => {
    for (const livePreviewLocalePrefix of ["always", "as-needed", { en: "", de: "deutsch" }] as const) {
      const merged = withAdminRoles({ models: [] }, { ...baseConfig, admin: { livePreview, livePreviewLocalePrefix } })
      expect(merged["livePreviewLocalePrefix"]).toEqual(livePreviewLocalePrefix)
    }
  })

  it("writes no prefix rule when the project set none", () => {
    expect(withAdminRoles({ models: [] }, { ...baseConfig, admin: { livePreview } })).not.toHaveProperty("livePreviewLocalePrefix")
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

  it("carries the preview language rule, the block patterns and the rich text settings too", () => {
    // Cloud's Studio reads only what a push stored, so each of these must ride along.
    const patterns = [{ name: "landing", label: "Landing", blocks: [{ type: "hero", data: { heading: "Hi" } }] }]
    const admin = { livePreviewLocalePrefix: "as-needed" as const, patterns, richText: { imageBucket: "media" } }
    const ast = withPublishing(AST, { ...baseConfig, admin })
    expect(ast.studio).toMatchObject({ livePreviewLocalePrefix: "as-needed", patterns, richText: { imageBucket: "media" } })
  })

  it("leaves the schema itself untouched", () => {
    const { studio: _studio, ...rest } = withPublishing(AST, baseConfig)
    expect(rest).toEqual(AST)
  })
})
