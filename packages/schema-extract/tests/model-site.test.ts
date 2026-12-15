import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { manifestMaps } from "../src/manifest-maps.js"
import { manifestSiteRebuild, manifestSiteRebuildTarget } from "../src/model-site.js"
import { extractSchemaAstFromTypes } from "../src/type-extractor.js"

// `site` says which models rebuild the project's static sites. The server rebuilds for a model only
// when the manifest names it, so a block the reader cannot honour must stop the push by name rather
// than leave the author sure the site follows a model it does not follow.

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function extract(body: string): ReturnType<typeof extractSchemaAstFromTypes> {
  const dir = mkdtempSync(join(tmpdir(), "supatype-site-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(
    schemaPath,
    `
import type { DateTime, Model, Optional, Public, UUID } from "@supatype/types"

${body}
`,
    "utf8",
  )
  return extractSchemaAstFromTypes(schemaPath, dir)
}

const post = (site: string): string => `
export type Post = Model<{
  id: UUID
  title: string
  published_at: Optional<DateTime>
}, {
  tableName: "posts"
  access: { read: Public }
  site: ${site}
}>`

const siteOf = (ast: ReturnType<typeof extractSchemaAstFromTypes>): unknown => ast?.models[0]?.annotations.platform.site

describe("reading a site block", () => {
  it("carries rebuild and visibleAt through to the AST", () => {
    const ast = extract(post(`{ rebuild: true; visibleAt: "published_at" }`))
    expect(siteOf(ast)).toEqual({ rebuild: true, visibleAt: "published_at" })
  })

  it("carries rebuild alone", () => {
    expect(siteOf(extract(post(`{ rebuild: true }`)))).toEqual({ rebuild: true })
  })

  it("emits nothing for a model without one", () => {
    expect(siteOf(extract(`export type Post = Model<{ id: UUID; title: string }, { access: { read: Public } }>`))).toBeUndefined()
  })
})

describe("refusing what push cannot serve", () => {
  it("refuses a list of site names until a project has several sites", () => {
    expect(() => extract(post(`{ rebuild: ["blog"] }`))).toThrow(
      'Model "Post": `site.rebuild` names sites (blog), but site names arrive with multi-site; until then use `rebuild: true`.',
    )
    expect(() => extract(post(`{ rebuild: readonly ["blog", "docs"] }`))).toThrow("site names arrive with multi-site")
  })

  it("refuses an empty list", () => {
    expect(() => extract(post(`{ rebuild: [] }`))).toThrow('Model "Post": `site.rebuild` is an empty list')
  })

  it("refuses a block with no rebuild", () => {
    expect(() => extract(post(`{ visibleAt: "published_at" }`))).toThrow('Model "Post": `site` needs `rebuild: true`')
  })

  it("refuses a visibleAt that is not a date or timestamp field", () => {
    expect(() => extract(post(`{ rebuild: true; visibleAt: "title" }`))).toThrow(
      'Model "Post": `site.visibleAt` names "title", which is a text field. It must be a date or timestamp field',
    )
  })

  it("refuses a visibleAt that is not a column of the model", () => {
    expect(() => extract(post(`{ rebuild: true; visibleAt: "goes_live" }`))).toThrow(
      'Model "Post": `site.visibleAt` names "goes_live", which is not a column of the model.',
    )
  })

  it("names a key that is not a setting", () => {
    expect(() => extract(post(`{ rebuild: true; visibleat: "published_at" }`))).toThrow("`site.visibleat` is not a setting of `site`")
  })

  it("names a setting written in a form it cannot read", () => {
    expect(() => extract(post(`{ rebuild: "all" }`))).toThrow("`site.rebuild` could not be read")
    expect(() => extract(post(`{ rebuild: true; visibleAt: string }`))).toThrow("`site.visibleAt` could not be read")
    expect(() => extract(post(`string`))).toThrow("`site` could not be read")
  })
})

describe("the site_rebuild manifest map", () => {
  it("is keyed by table, with the model name and visibility column", () => {
    const ast = extract(post(`{ rebuild: true; visibleAt: "published_at" }`))
    expect(manifestMaps(ast, {}).site_rebuild).toEqual({ posts: { model: "Post", sites: "all", visibleAt: "published_at" } })
  })

  it("is empty for a schema with no declaration, so the key is removed", () => {
    const ast = extract(`export type Post = Model<{ id: UUID; title: string }, { access: { read: Public } }>`)
    expect(manifestMaps(ast, {}).site_rebuild).toEqual({})
  })

  it("keys by the table as Postgres keeps the name", () => {
    const long = `${"a".repeat(70)}`
    const ast = { models: [{ name: "Long", annotations: { db: { tableName: long }, platform: { site: { rebuild: true } } } }] }
    expect(Object.keys(manifestSiteRebuild(ast))).toEqual(["a".repeat(63)])
  })

  it("skips a model with no table name, and a list that holds no names", () => {
    const noTable = { name: "A", annotations: { platform: { site: { rebuild: true } } } }
    const empty = { name: "B", annotations: { db: { tableName: "bs" }, platform: { site: { rebuild: [1] } } } }
    expect(manifestSiteRebuild({ models: [noTable, empty] })).toEqual({})
  })
})

describe("the site_rebuild_target manifest map", () => {
  it("names each secret and never holds a value", () => {
    const map = manifestSiteRebuildTarget({
      build: { rebuild: { target: { kind: "github", repo: "acme/site", token: "env(SITE_GITHUB_TOKEN)" } } },
    })
    expect(map).toEqual({ kind: "github", repo: "acme/site", token: { env: "SITE_GITHUB_TOKEN" } })
    expect(manifestSiteRebuildTarget({ build: { rebuild: { target: { kind: "webhook", url: "https://ci.example.com/hook", secret: "env(HOOK_SECRET)" } } } })).toEqual({
      kind: "webhook",
      url: "https://ci.example.com/hook",
      secret: { env: "HOOK_SECRET" },
    })
  })

  it("sends a webhook URL held in the environment as its name, and a literal one as it is", () => {
    const wire = manifestSiteRebuildTarget({ build: { rebuild: { target: { kind: "webhook", url: "env(BUILD_HOOK)", secret: "env(HOOK_SECRET)" } } } })
    expect(wire).toEqual({ kind: "webhook", url: { env: "BUILD_HOOK" }, secret: { env: "HOOK_SECRET" } })
  })

  it("keeps a github event when set", () => {
    const map = manifestSiteRebuildTarget({
      build: { rebuild: { target: { kind: "github", repo: "acme/site", event: "content", token: "env(T)" } } },
    })
    expect(map).toMatchObject({ event: "content" })
  })

  it("passes a supatype target through with no secret fields", () => {
    expect(manifestSiteRebuildTarget({ build: { rebuild: { target: { kind: "supatype" } } } })).toEqual({ kind: "supatype" })
  })

  it("is empty with no target, so the key is removed", () => {
    expect(manifestSiteRebuildTarget({})).toEqual({})
    expect(manifestMaps({}, {}).site_rebuild_target).toEqual({})
  })

  it("refuses a literal where a reference is required, so no value can be sent", () => {
    expect(() => manifestSiteRebuildTarget({ build: { rebuild: { target: { kind: "github", repo: "a/b", token: "ghp_abc" } } } })).toThrow("env(")
  })
})
