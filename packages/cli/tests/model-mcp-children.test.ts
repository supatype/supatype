import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ManifestMcpModel } from "@supatype/shared"
import { afterEach, describe, expect, it } from "vitest"
import { manifestMcpApp } from "@supatype/schema-extract/mcp-app-manifest"
import { validateProjectConfig, type SupatypeProjectConfig } from "../src/project-config.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"
import { extractSchemaAstFromTypes } from "@supatype/schema-extract/type-extractor"

// `mcp.children` lets an agent write a parent and its children in one call (phase 4, spec 3 and 3.1).
// Push refuses what the server could not honour, naming the model, the relation and the fix.

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function extract(body: string): ReturnType<typeof extractSchemaAstFromTypes> {
  const dir = mkdtempSync(join(tmpdir(), "supatype-mcp-children-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(
    schemaPath,
    `import type { HasMany, HasOne, LoggedIn, Model, Owner, RelatedTo, SupatypeAuthUserId, UUID } from "@supatype/types"\n${body}\n`,
    "utf8",
  )
  return extractSchemaAstFromTypes(schemaPath, dir)
}

const config = (): SupatypeProjectConfig =>
  validateProjectConfig(
    {
      project: { name: "acme" },
      server: { mode: "standalone" },
      app: { mode: "none" },
      database: { provider: "docker" },
      versions: { postgres: "17.2", deno: DENO_RELEASE_PIN },
      mcp: { app: { enabled: true } },
    },
    "supatype.config.ts",
  )

interface Pieces {
  /** The `children` setting on the parent, as written. */
  children?: string
  /** Replaces the parent's `fields: HasMany<InterfaceField>` member. */
  relation?: string
  parentExpose?: string
  parentOptions?: string
  /** Replaces the child's `interface: RelatedTo<...>` member. */
  childKey?: string
  childMcp?: string
  childOptions?: string
}

const DEFAULT_CHILDREN = `children: { fields: { ops: ["create", "update", "delete"], max: 50 } }`
const DEFAULT_CHILD_MCP = `mcp: { description: "One field of an interface", expose: ["read", "create", "update", "delete"] }`

function schema(pieces: Pieces = {}): string {
  return `
export type Interface = Model<{
  id: UUID
  owner_id: SupatypeAuthUserId
  name: string
  ${pieces.relation ?? "fields: HasMany<InterfaceField>"}
}, {
  access: { read: Owner<"owner_id">; create: LoggedIn; update: Owner<"owner_id"> }
  ${pieces.parentOptions ?? ""}
  mcp: { description: "A data interface the user designs"; expose: ${pieces.parentExpose ?? `["read", "create", "update"]`}; ${pieces.children ?? DEFAULT_CHILDREN} }
}>

export type InterfaceField = Model<{
  id: UUID
  ${pieces.childKey ?? `interface: RelatedTo<Interface, { required: true; onDelete: "cascade" }>`}
  name: string
}, {
  access: { read: LoggedIn; create: LoggedIn; update: LoggedIn; delete: LoggedIn }
  ${pieces.childOptions ?? ""}
  ${pieces.childMcp ?? DEFAULT_CHILD_MCP}
}>`
}

const refusal = (message: string): RegExp => new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))

describe("mcp.children declaration", () => {
  it("reaches the AST as written", () => {
    const ast = extract(schema())
    expect(ast?.models[0]?.annotations.platform.mcp?.children).toEqual({ fields: { ops: ["create", "update", "delete"], max: 50 } })
  })

  describe("push refuses (N-T1)", () => {
    it("1: a field that is not a HasMany of the model", () => {
      expect(() => extract(schema({ children: `children: { nope: { ops: ["create"] } }` }))).toThrow(
        refusal('Model "Interface": `mcp.children` names "nope", which is not a field of the model. Key it by a HasMany field such as "fields".'),
      )
      expect(() => extract(schema({ children: `children: { name: { ops: ["create"] } }` }))).toThrow(
        refusal('Model "Interface": `mcp.children` names "name", which is not a HasMany relation.'),
      )
      expect(() => extract(schema({ relation: "fields: HasOne<InterfaceField>" }))).toThrow(
        refusal('Model "Interface": `mcp.children` names "fields", which is not a HasMany relation.'),
      )
    })

    it("2: a child with no RelatedTo back to the parent, or two with no via, or a via that is not one", () => {
      expect(() => extract(schema({ childKey: "owner_id: SupatypeAuthUserId" }))).toThrow(
        refusal('Model "Interface": `mcp.children.fields` needs "InterfaceField" to have a RelatedTo field pointing back to "Interface", and it has none.'),
      )
      const two = `interface: RelatedTo<Interface>\n  other: RelatedTo<Interface>`
      expect(() => extract(schema({ childKey: two }))).toThrow(
        refusal('Model "Interface": `mcp.children.fields` is ambiguous: "InterfaceField" has 2 RelatedTo fields pointing at "Interface" (interface, other). Name one with `via`.'),
      )
      expect(() => extract(schema({ childKey: two, children: `children: { fields: { ops: ["create"]; via: "name" } }` }))).toThrow(
        refusal('Model "Interface": `mcp.children.fields.via` is "name", which is not a RelatedTo field of "InterfaceField" pointing at "Interface" (interface, other).'),
      )
    })

    it("2: accepts via when there are two", () => {
      const two = `interface: RelatedTo<Interface>\n  other: RelatedTo<Interface>`
      const ast = extract(schema({ childKey: two, children: `children: { fields: { ops: ["create"]; via: "other" } }` }))
      expect(ast?.models[0]?.annotations.platform.mcp?.children).toEqual({ fields: { ops: ["create"], via: "other" } })
    })

    it("3: a child with no mcp block, or one that does not expose a listed op", () => {
      expect(() => extract(schema({ childMcp: "" }))).toThrow(
        refusal('Model "Interface": `mcp.children.fields` writes "InterfaceField", which has no `mcp` block. Give it one that exposes create, update, delete.'),
      )
      const readOnly = `mcp: { description: "d"; expose: ["read", "create"] }`
      expect(() => extract(schema({ childMcp: readOnly }))).toThrow(
        refusal('Model "Interface": `mcp.children.fields` lists update, delete, but "InterfaceField" does not expose them in `mcp.expose`. Expose them there or drop them from `ops`.'),
      )
    })

    it("3: an ops list that is empty or names something that is not an op", () => {
      expect(() => extract(schema({ children: `children: { fields: { ops: [] } }` }))).toThrow(
        refusal('Model "Interface": `mcp.children.fields.ops` lists no operation. List at least one of create, update, delete.'),
      )
      expect(() => extract(schema({ children: `children: { fields: { ops: ["create", "publish"] } }` }))).toThrow(
        refusal('Model "Interface": `mcp.children.fields.ops` names "publish", which is not a child operation (create, update, delete).'),
      )
    })

    it("4: update or delete without update on the parent", () => {
      expect(() => extract(schema({ parentExpose: `["read", "create"]` }))).toThrow(
        refusal('Model "Interface": `mcp.children.fields` lists update, delete, which are written through the parent\'s update tool, but the model does not expose update. Add "update" to `mcp.expose` or drop them from `ops`.'),
      )
    })

    it("4: create alone is fine without update on the parent", () => {
      const children = `children: { fields: { ops: ["create"] } }`
      expect(extract(schema({ parentExpose: `["read", "create"]`, children }))).not.toBeNull()
    })

    it("5: a parent that exposes neither create nor update", () => {
      expect(() => extract(schema({ parentExpose: `["read"]`, children: `children: { fields: { ops: ["create"] } }` }))).toThrow(
        refusal('Model "Interface": `mcp.children` needs "create" or "update" in `mcp.expose`, since nothing else could carry the children.'),
      )
    })

    it("6: a child that itself declares children", () => {
      const nested = `mcp: { description: "d"; expose: ["read", "create", "update", "delete"]; children: { subs: { ops: ["create"] } } }`
      expect(() => extract(schema({ childMcp: nested, childKey: `interface: RelatedTo<Interface>\n  subs: HasMany<Interface>` }))).toThrow(
        refusal('Model "Interface": `mcp.children.fields` writes "InterfaceField", which declares `mcp.children` itself. Nesting goes one level; drop it from "InterfaceField".'),
      )
    })

    it.each(["0", "51", "1.5", "-1"])("7: max %s", (max) => {
      expect(() => extract(schema({ children: `children: { fields: { ops: ["create"]; max: ${max} } }` }))).toThrow(
        refusal('Model "Interface": `mcp.children.fields.max` must be a whole number from 1 to 50.'),
      )
    })

    it("7: max that is not a literal number is unreadable", () => {
      expect(() => extract(schema({ children: `children: { fields: { ops: ["create"]; max: number } }` }))).toThrow(
        refusal('Model "Interface": `mcp.children.fields.max` could not be read.'),
      )
    })

    it("8 (N-T15): a parent that keeps drafts", () => {
      expect(() => extract(schema({ parentOptions: "versions: true" }))).toThrow(
        refusal('Model "Interface": `mcp.children` cannot be used on a model that keeps drafts: a draft holds no children. Use `versions: { drafts: false }` or drop `children`.'),
      )
    })

    it("8 (N-T15): a child that keeps drafts", () => {
      expect(() => extract(schema({ childOptions: "versions: true" }))).toThrow(
        refusal('Model "Interface": `mcp.children.fields` writes "InterfaceField", which keeps drafts, and a draft cannot be written under a parent. Use `versions: { drafts: false }` on it or drop the relation from `children`.'),
      )
    })

    it("8: history-only versions on either side are accepted", () => {
      const ast = extract(schema({ parentOptions: "versions: { drafts: false }", childOptions: "versions: { drafts: false }" }))
      expect(ast).not.toBeNull()
    })
  })
})

describe("manifest children and drafts", () => {
  const modelOf = (body: string): ManifestMcpModel => {
    const app = manifestMcpApp(extract(body), config())
    const model = "models" in app ? app.models[0] : undefined
    if (model === undefined) throw new Error("the manifest has no model")
    return model
  }

  it("emits children as the spec shows, with the default max of 50 filled in", () => {
    const entry = modelOf(schema({ children: `children: { fields: { ops: ["create", "update", "delete"] } }` }))
    expect(entry.children).toEqual([
      { field: "fields", table: "interface_field", schema: "public", foreign_key: ["interface_id"], references: ["id"], ops: ["create", "update", "delete"], max: 50 },
    ])
  })

  it("emits the declared max, and the foreign key picked by via", () => {
    const two = `interface: RelatedTo<Interface>\n  other: RelatedTo<Interface>`
    const entry = modelOf(schema({ childKey: two, children: `children: { fields: { ops: ["create"]; max: 7; via: "other" } }` }))
    expect(entry.children).toEqual([
      { field: "fields", table: "interface_field", schema: "public", foreign_key: ["other_id"], references: ["id"], ops: ["create"], max: 7 },
    ])
  })

  it("leaves children out when the model declares none", () => {
    const entry = modelOf(schema({ children: "" }))
    expect("children" in entry).toBe(false)
  })

  it("says whether a model keeps drafts, apart from whether it has versions", () => {
    const plain = modelOf(schema({ children: "" }))
    expect(plain).toMatchObject({ versions: false, drafts: false })
    const history = modelOf(schema({ children: "", parentOptions: "versions: { drafts: false }" }))
    expect(history).toMatchObject({ versions: true, drafts: false })
    const drafts = modelOf(schema({ children: "", parentOptions: "versions: true" }))
    expect(drafts).toMatchObject({ versions: true, drafts: true })
  })
})
