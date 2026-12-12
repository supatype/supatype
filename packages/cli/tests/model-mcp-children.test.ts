import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ManifestMcpModel } from "@supatype/shared"
import { afterEach, describe, expect, it } from "vitest"
import { manifestMcpApp } from "@supatype/schema-extract/mcp-app-manifest"
import { manifestMaps } from "../src/model-hooks.js"
import { validateProjectConfig, type SupatypeProjectConfig } from "../src/project-config.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"
import { extractSchemaAstFromTypes } from "@supatype/schema-extract/type-extractor"

// `children` lets a parent and its children be written in one call, by a form, the client or, with
// `mcp.children: true`, an agent (phase 4, spec 3 and 3.1; nested child forms plan, section 7.1).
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
  /** The `children` setting on the parent's meta, as written. */
  children?: string
  /** The `children` setting inside the parent's `mcp` block, as written. */
  mcpChildren?: string
  /** Replaces the parent's whole `mcp` block. */
  parentMcp?: string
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
  ${pieces.children ?? DEFAULT_CHILDREN}
  ${pieces.parentMcp ?? `mcp: { description: "A data interface the user designs"; expose: ${pieces.parentExpose ?? `["read", "create", "update"]`}; ${pieces.mcpChildren ?? "children: true"} }`}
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

const TWO_BACK_REFERENCES = `interface: RelatedTo<Interface>\n  other: RelatedTo<Interface>`
const READ_ONLY_CHILD_MCP = `mcp: { description: "d"; expose: ["read", "create"] }`
const LEGACY_MCP_CHILDREN = `children: { fields: { ops: ["create", "update", "delete"], max: 50 } }`

describe("children declaration", () => {
  it("reaches the AST as written, with the MCP opt in beside it", () => {
    const platform = extract(schema())?.models[0]?.annotations.platform
    expect(platform?.children).toEqual({ fields: { ops: ["create", "update", "delete"], max: 50 } })
    expect(platform?.mcp?.children).toBe(true)
  })

  it("is accepted on a model with no mcp block, and the child needs none", () => {
    const ast = extract(schema({ parentMcp: "", childMcp: "" }))
    expect(ast?.models[0]?.annotations.platform.children).toEqual({ fields: { ops: ["create", "update", "delete"], max: 50 } })
    expect(ast?.models[0]?.annotations.platform.mcp).toBeUndefined()
  })

  it("leaves mcp.children out of the AST when the model does not opt in", () => {
    const platform = extract(schema({ mcpChildren: "" }))?.models[0]?.annotations.platform
    expect(platform?.children).toBeDefined()
    expect(platform?.mcp?.children).toBeUndefined()
  })

  describe("push refuses", () => {
    it("a field that is not a HasMany or HasOne of the model", () => {
      expect(() => extract(schema({ children: `children: { nope: { ops: ["create"] } }`, parentMcp: "" }))).toThrow(
        refusal('Model "Interface": `children` names "nope", which is not a field of the model. Key it by a HasMany or HasOne field such as "fields".'),
      )
      expect(() => extract(schema({ children: `children: { name: { ops: ["create"] } }`, parentMcp: "" }))).toThrow(
        refusal('Model "Interface": `children` names "name", which is not a HasMany or HasOne relation.'),
      )
      expect(() => extract(schema({ relation: "fields: RelatedTo<InterfaceField>", parentMcp: "" }))).toThrow(
        refusal('Model "Interface": `children` names "fields", which is not a HasMany or HasOne relation.'),
      )
    })

    it("a child with no RelatedTo back to the parent, or two with no via, or a via that is not one", () => {
      expect(() => extract(schema({ childKey: "owner_id: SupatypeAuthUserId", parentMcp: "" }))).toThrow(
        refusal('Model "Interface": `children.fields` needs "InterfaceField" to have a RelatedTo field pointing back to "Interface", and it has none.'),
      )
      expect(() => extract(schema({ childKey: TWO_BACK_REFERENCES, parentMcp: "" }))).toThrow(
        refusal('Model "Interface": `children.fields` is ambiguous: "InterfaceField" has 2 RelatedTo fields pointing at "Interface" (interface, other). Name one with `via`.'),
      )
      const children = `children: { fields: { ops: ["create"]; via: "name" } }`
      expect(() => extract(schema({ childKey: TWO_BACK_REFERENCES, children, parentMcp: "" }))).toThrow(
        refusal('Model "Interface": `children.fields.via` is "name", which is not a RelatedTo field of "InterfaceField" pointing at "Interface" (interface, other).'),
      )
    })

    it("accepts via when there are two", () => {
      const children = `children: { fields: { ops: ["create"]; via: "other" } }`
      const ast = extract(schema({ childKey: TWO_BACK_REFERENCES, children, parentMcp: "" }))
      expect(ast?.models[0]?.annotations.platform.children).toEqual({ fields: { ops: ["create"], via: "other" } })
    })

    it("a child that has no mcp block, or does not expose a listed op, when mcp.children is true", () => {
      expect(() => extract(schema({ childMcp: "" }))).toThrow(
        refusal('Model "Interface": `children.fields` writes "InterfaceField", and `mcp.children` is true, so the MCP tools carry it, but "InterfaceField" has no `mcp` block. Give it one that exposes create, update, delete, or drop `mcp.children`.'),
      )
      expect(() => extract(schema({ childMcp: READ_ONLY_CHILD_MCP }))).toThrow(
        refusal('Model "Interface": `children.fields` writes "InterfaceField", and `mcp.children` is true, so the MCP tools carry it, but "InterfaceField" does not expose update, delete in `mcp.expose`. Expose them there or drop them from `ops`.'),
      )
    })

    it("an ops list that is empty or names something that is not an op", () => {
      expect(() => extract(schema({ children: `children: { fields: { ops: [] } }`, parentMcp: "" }))).toThrow(
        refusal('Model "Interface": `children.fields.ops` lists no operation. List at least one of create, update, delete.'),
      )
      expect(() => extract(schema({ children: `children: { fields: { ops: ["create", "publish"] } }`, parentMcp: "" }))).toThrow(
        refusal('Model "Interface": `children.fields.ops` names "publish", which is not a child operation (create, update, delete).'),
      )
    })

    it("update or delete without update on the parent, when mcp.children is true", () => {
      expect(() => extract(schema({ parentExpose: `["read", "create"]` }))).toThrow(
        refusal('Model "Interface": `children.fields` lists update, delete, which are written through the parent\'s update tool, but the model does not expose update. Add "update" to `mcp.expose` or drop them from `ops`.'),
      )
    })

    it("create alone is fine without update on the parent", () => {
      const children = `children: { fields: { ops: ["create"] } }`
      expect(extract(schema({ parentExpose: `["read", "create"]`, children }))).not.toBeNull()
    })

    it("a parent that exposes neither create nor update, when mcp.children is true", () => {
      expect(() => extract(schema({ parentExpose: `["read"]`, children: `children: { fields: { ops: ["create"] } }` }))).toThrow(
        refusal('Model "Interface": `mcp.children` needs "create" or "update" in `mcp.expose`, since nothing else could carry the children.'),
      )
    })

    it("a child that itself declares children", () => {
      const childOptions = `children: { subs: { ops: ["create"] } }`
      const childKey = `interface: RelatedTo<Interface>\n  subs: HasMany<Interface>`
      expect(() => extract(schema({ childOptions, childKey, parentMcp: "" }))).toThrow(
        refusal('Model "Interface": `children.fields` writes "InterfaceField", which declares `children` itself. Nesting goes one level; drop it from "InterfaceField".'),
      )
    })

    it.each(["0", "51", "1.5", "-1"])("max %s", (max) => {
      expect(() => extract(schema({ children: `children: { fields: { ops: ["create"]; max: ${max} } }`, parentMcp: "" }))).toThrow(
        refusal('Model "Interface": `children.fields.max` must be a whole number from 1 to 50.'),
      )
    })

    it("a max that is not a literal number is unreadable", () => {
      expect(() => extract(schema({ children: `children: { fields: { ops: ["create"]; max: number } }`, parentMcp: "" }))).toThrow(
        refusal('Model "Interface": `children.fields.max` could not be read.'),
      )
    })

    it("a parent that keeps drafts, with or without an mcp block", () => {
      const message = refusal('Model "Interface": `children` cannot be used on a model that keeps drafts: a draft holds no children. Use `versions: { drafts: false }` or drop `children`.')
      expect(() => extract(schema({ parentOptions: "versions: true" }))).toThrow(message)
      expect(() => extract(schema({ parentOptions: "versions: true", parentMcp: "" }))).toThrow(message)
    })

    it("a child that keeps drafts, with or without an mcp block", () => {
      const message = refusal('Model "Interface": `children.fields` writes "InterfaceField", which keeps drafts, and a draft cannot be written under a parent. Use `versions: { drafts: false }` on it or drop the relation from `children`.')
      expect(() => extract(schema({ childOptions: "versions: true" }))).toThrow(message)
      expect(() => extract(schema({ childOptions: "versions: true", parentMcp: "", childMcp: "" }))).toThrow(message)
    })

    it("mcp.children: true on a model that declares no children", () => {
      expect(() => extract(schema({ children: "" }))).toThrow(
        refusal('Model "Interface": `mcp.children` is true but the model declares no `children` for the tools to carry. Declare them in `children` or drop `mcp.children`.'),
      )
    })

    it("both forms on one model", () => {
      expect(() => extract(schema({ mcpChildren: LEGACY_MCP_CHILDREN }))).toThrow(
        refusal('Model "Interface": declares `children` and the object form of `mcp.children`. Keep the relations in `children` and set `mcp.children` to `true`.'),
      )
    })
  })

  it("accepts history-only versions on either side", () => {
    const ast = extract(schema({ parentOptions: "versions: { drafts: false }", childOptions: "versions: { drafts: false }" }))
    expect(ast).not.toBeNull()
  })
})

describe("the deprecated object form of mcp.children", () => {
  const legacy = (pieces: Pieces = {}): string => schema({ children: "", mcpChildren: LEGACY_MCP_CHILDREN, ...pieces })

  it("is read as children plus mcp.children: true", () => {
    const platform = extract(legacy())?.models[0]?.annotations.platform
    expect(platform?.children).toEqual({ fields: { ops: ["create", "update", "delete"], max: 50 } })
    expect(platform?.mcp?.children).toBe(true)
  })

  it("warns, naming the model", () => {
    expect(extract(legacy())?.warnings).toContain(
      'Model "Interface": `mcp.children` as an object is deprecated and will be removed in the next release. ' +
        "It was read as `children` on the model plus `mcp: { children: true }`. Move the object to `children` and set `mcp.children` to `true`.",
    )
  })

  it("does not warn for the new form", () => {
    expect((extract(schema())?.warnings ?? []).filter((line) => line.includes("deprecated"))).toEqual([])
  })

  it("is still checked: the same refusals, now naming `children`", () => {
    const children = `children: { fields: { ops: ["create"]; max: 51 } }`
    expect(() => extract(legacy({ mcpChildren: children }))).toThrow(refusal("`children.fields.max` must be a whole number from 1 to 50."))
  })

  it("a setting that cannot be read is still named under mcp", () => {
    const children = `children: { fields: { ops: ["create"]; max: number } }`
    expect(() => extract(legacy({ mcpChildren: children }))).toThrow(refusal('Model "Interface": `mcp.children.fields.max` could not be read.'))
  })
})

describe("manifest children and drafts", () => {
  const modelOf = (body: string): ManifestMcpModel => {
    const app = manifestMcpApp(extract(body), config())
    const model = "models" in app ? app.models[0] : undefined
    if (model === undefined) throw new Error("the manifest has no model")
    return model
  }
  const summaryOf = (body: string) => manifestMaps(extract(body), config()).models["Interface"]

  const FIELDS_CHILD = { field: "fields", kind: "hasMany", table: "interface_field", schema: "public", foreign_key: ["interface_id"], references: ["id"], ops: ["create", "update", "delete"], max: 50 }

  it("emits children as the spec shows, with the default max of 50 filled in", () => {
    const entry = modelOf(schema({ children: `children: { fields: { ops: ["create", "update", "delete"] } }` }))
    expect(entry.children).toEqual([FIELDS_CHILD])
  })

  it("emits the declared max, and the foreign key picked by via", () => {
    const children = `children: { fields: { ops: ["create"]; max: 7; via: "other" } }`
    const entry = modelOf(schema({ childKey: TWO_BACK_REFERENCES, children }))
    expect(entry.children).toEqual([
      { field: "fields", kind: "hasMany", table: "interface_field", schema: "public", foreign_key: ["other_id"], references: ["id"], ops: ["create"], max: 7 },
    ])
  })

  it("fills the mcp_app model only when mcp.children is true", () => {
    expect("children" in modelOf(schema({ mcpChildren: "" }))).toBe(false)
    expect(modelOf(schema()).children).toEqual([FIELDS_CHILD])
  })

  it("gives the same mcp_app JSON from the deprecated object form as the new form", () => {
    const fromNew = modelOf(schema())
    const fromOld = modelOf(schema({ children: "", mcpChildren: LEGACY_MCP_CHILDREN }))
    expect(fromOld).toEqual(fromNew)
  })

  it("leaves children out when the model declares none", () => {
    const entry = modelOf(schema({ children: "", mcpChildren: "" }))
    expect("children" in entry).toBe(false)
  })

  it("lists children in the models map for a model with no mcp block", () => {
    const entry = summaryOf(schema({ parentMcp: "", childMcp: "" }))
    expect(entry?.children).toEqual([FIELDS_CHILD])
  })

  it("lists children in the models map whether or not mcp opts in, and leaves them out when none are declared", () => {
    expect(summaryOf(schema({ mcpChildren: "" }))?.children).toEqual([FIELDS_CHILD])
    expect(summaryOf(schema())?.children).toEqual([FIELDS_CHILD])
    const none = summaryOf(schema({ children: "", mcpChildren: "" }))
    expect(none !== undefined && "children" in none).toBe(false)
  })

  it("lists children in the models map for the deprecated form too", () => {
    expect(summaryOf(schema({ children: "", mcpChildren: LEGACY_MCP_CHILDREN }))?.children).toEqual([FIELDS_CHILD])
  })

  it("says whether a model keeps drafts, apart from whether it has versions", () => {
    const base = { children: "", mcpChildren: "" }
    const plain = modelOf(schema(base))
    expect(plain).toMatchObject({ versions: false, drafts: false })
    const history = modelOf(schema({ ...base, parentOptions: "versions: { drafts: false }" }))
    expect(history).toMatchObject({ versions: true, drafts: false })
    const drafts = modelOf(schema({ ...base, parentOptions: "versions: true" }))
    expect(drafts).toMatchObject({ versions: true, drafts: true })
  })
})
