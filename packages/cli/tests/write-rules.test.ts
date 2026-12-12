import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { generateInsertType, generateUpdateType } from "@supatype/schema-extract/augmentation-generator"
import { manifestMaps } from "../src/model-hooks.js"
import { validateProjectConfig, type SupatypeProjectConfig } from "../src/project-config.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"
import type { FieldAstV2 } from "@supatype/schema-extract/schema-ast-v2"
import { extractSchemaAstFromTypes } from "@supatype/schema-extract/type-extractor"

// Write rules (Write-Rules-And-Aggregate-Versions plan, section 4): `Immutable`, `CreatedBy` and
// `UpdatedBy`, `inheritFrom`, has-one children, versions `include` and `labels`, and a key that is
// also a relation. The extractor writes them into the AST; push refuses what the database could not
// honour, naming the model and the field.

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const HEAD = `import type {
  CreatedBy, Generated, HasMany, HasOne, Immutable, LoggedIn, ManyToMany, Model, Optional, Owner, PrimaryKey, Private,
  RelatedTo, UpdatedBy, UUID,
} from "@supatype/types"`

function extract(body: string) {
  const dir = mkdtempSync(join(tmpdir(), "supatype-write-rules-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(schemaPath, `${HEAD}\n${body}\n`, "utf8")
  const ast = extractSchemaAstFromTypes(schemaPath, dir)
  if (ast === null) throw new Error("no models extracted")
  return ast
}

function field(ast: ReturnType<typeof extract>, model: string, name: string): FieldAstV2 {
  const found = ast.models.find((m) => m.name === model)?.fields[name]
  if (found === undefined) throw new Error(`no field ${model}.${name}`)
  return found
}

const db = (f: FieldAstV2): Record<string, unknown> => ({ ...f.annotations?.db })

const TENANT = `
export type Organization = Model<{ id: UUID; name: string }>
export type Interface = Model<{
  id: UUID
  organization: Immutable<RelatedTo<Organization, { required: true }>>
  name: string
  fields: HasMany<InterfaceField>
}>
export type InterfaceField = Model<{
  id: UUID
  interface: RelatedTo<Interface, { required: true; onDelete: "cascade" }>
  organization: RelatedTo<Organization, { required: true; inheritFrom: "interface" }>
  name: string
}>`

describe("Immutable<F>", () => {
  it("marks a scalar column immutable in the db annotations", () => {
    const ast = extract(`export type Doc = Model<{ id: UUID; tenant: Immutable<UUID>; title: string }>`)
    expect(db(field(ast, "Doc", "tenant"))["immutable"]).toBe(true)
    expect(db(field(ast, "Doc", "title"))["immutable"]).toBeUndefined()
  })

  it("marks a belongsTo relation immutable, and keeps its link column", () => {
    const f = field(extract(TENANT), "Interface", "organization")
    expect(db(f)["immutable"]).toBe(true)
    expect(db(f)["foreignKey"]).toBe("organization_id")
  })

  it("is refused on a HasMany, a HasOne and a ManyToMany field, naming the model and field", () => {
    for (const relation of ["HasMany", "HasOne", "ManyToMany"]) {
      expect(() =>
        extract(`
export type Tag = Model<{ id: UUID; doc: RelatedTo<Doc> }>
export type Doc = Model<{ id: UUID; tags: Immutable<${relation}<Tag>> }>`),
      ).toThrow(/Model 'Doc': field 'tags' is Immutable, but a (HasMany|HasOne|ManyToMany) field has no column of its own/)
    }
  })

  it("is refused on a generated column", () => {
    expect(() =>
      extract(`export type Doc = Model<{ id: UUID; a: string; b: Immutable<Generated<string, "lower(a)">> }>`),
    ).toThrow(/Model 'Doc': field 'b' is Immutable, but a generated column is computed by the database/)
  })
})

describe("CreatedBy and UpdatedBy", () => {
  const source = `export type Doc = Model<{
  id: UUID
  created_by: CreatedBy
  updated_by: Optional<UpdatedBy<{ onDelete: "setNull" }>>
}>`

  it("are auth user ids that the database stamps", () => {
    const ast = extract(source)
    expect(field(ast, "Doc", "created_by").kind).toBe("uuid")
    expect(db(field(ast, "Doc", "created_by"))).toMatchObject({ authUserId: true, stamp: "createdBy", pgType: "UUID" })
    expect(db(field(ast, "Doc", "updated_by"))).toMatchObject({ authUserId: true, stamp: "updatedBy", authUserOnDelete: "setNull" })
  })

  it("make CreatedBy immutable, and leave UpdatedBy writable", () => {
    const ast = extract(source)
    expect(db(field(ast, "Doc", "created_by"))["immutable"]).toBe(true)
    expect(db(field(ast, "Doc", "updated_by"))["immutable"]).toBeUndefined()
  })

  it("refuse an option other than onDelete", () => {
    expect(() =>
      extract(`export type Doc = Model<{ id: UUID; created_by: CreatedBy<{ generated: "x" }> }>`),
    ).toThrow(/Field "created_by": CreatedBy<…> takes onDelete, not generated/)
  })

  it("are optional in the generated insert and update types", () => {
    const fields = Object.fromEntries(
      Object.entries(extract(source).models[0]?.fields ?? {}).map(([name, meta]) => [name, { ...meta }]),
    )
    expect(generateInsertType(fields)).toMatch(/"?created_by"?\?: string/)
    expect(generateUpdateType(fields)).toMatch(/"?created_by"?\?: string/)
  })
})

describe("inheritFrom", () => {
  it("is written on the relation, and makes it immutable", () => {
    const f = field(extract(TENANT), "InterfaceField", "organization")
    expect(db(f)).toMatchObject({ inheritFrom: "interface", immutable: true, foreignKey: "organization_id" })
  })

  it("makes the inheriting column optional on insert", () => {
    const fields = extract(TENANT).models.find((m) => m.name === "InterfaceField")?.fields ?? {}
    expect(generateInsertType({ ...fields })).toMatch(/"?organization_id"?\?: string/)
  })

  it("is refused when it names a field the model does not have", () => {
    expect(() => extract(TENANT.replace('inheritFrom: "interface"', 'inheritFrom: "nope"'))).toThrow(
      /Model 'InterfaceField': field 'organization' inherits from 'nope', which is not a field of the model/,
    )
  })

  it("is refused when it names a field that is not a RelatedTo", () => {
    expect(() => extract(TENANT.replace('inheritFrom: "interface"', 'inheritFrom: "name"'))).toThrow(
      /Model 'InterfaceField': field 'organization' inherits from 'name', which is not a RelatedTo relation of the model/,
    )
  })

  it("is refused when it names itself", () => {
    expect(() => extract(TENANT.replace('inheritFrom: "interface"', 'inheritFrom: "organization"'))).toThrow(
      /Model 'InterfaceField': field 'organization' inherits from itself/,
    )
  })

  it("is refused when the model it points through lacks the column", () => {
    const source = TENANT.replace("organization: Immutable<RelatedTo<Organization, { required: true }>>", "owner: UUID")
    expect(() => extract(source)).toThrow(
      /Model 'InterfaceField': field 'organization' inherits from 'interface', but 'Interface' has no RelatedTo field 'organization' to copy/,
    )
  })

  it("is refused when the parent's relation of that name points at another model", () => {
    const source = `${TENANT}\nexport type Team = Model<{ id: UUID }>`.replace(
      "organization: Immutable<RelatedTo<Organization, { required: true }>>",
      "organization: RelatedTo<Team>",
    )
    expect(() => extract(source)).toThrow(
      /Model 'InterfaceField': field 'organization' inherits from 'interface', but 'Interface.organization' points at 'Team', not 'Organization'/,
    )
  })

  it("is refused when the parent's relation of that name may change", () => {
    const source = TENANT.replace(
      "organization: Immutable<RelatedTo<Organization, { required: true }>>",
      "organization: RelatedTo<Organization, { required: true }>",
    )
    expect(() => extract(source)).toThrow(
      /Model 'InterfaceField': field 'organization' inherits from 'interface', but 'Interface\.organization' is not immutable: a 'Interface' moved after its rows copied it would leave them behind\. Mark 'organization' on 'Interface' `Immutable`\./,
    )
  })

  it("takes a parent's relation that is itself inherited, which never changes", () => {
    const chained = `${TENANT}
export type Choice = Model<{
  id: UUID
  field: RelatedTo<InterfaceField, { required: true }>
  organization: RelatedTo<Organization, { required: true; inheritFrom: "field" }>
}>`
    expect(() => extract(chained)).not.toThrow()
  })

  it("is refused on a HasMany, which has no link to fill", () => {
    expect(() =>
      extract(`export type Doc = Model<{ id: UUID; tags: HasMany<Tag, { inheritFrom: "x" }> }>\nexport type Tag = Model<{ id: UUID; doc: RelatedTo<Doc> }>`),
    ).toThrow(/Model 'Doc': field 'tags' sets inheritFrom, which only RelatedTo takes/)
  })
})

describe("a key that is also a relation", () => {
  const SHARED = `
export type Entity = Model<{ id: UUID; name: string; detail: HasOne<Component> }>
export type Component = Model<{ id: PrimaryKey<RelatedTo<Entity>>; note: string }>`

  it("keeps the primary key, names the link column after the field and cascades with the parent", () => {
    const f = field(extract(SHARED), "Component", "id")
    expect(f).toMatchObject({ kind: "relation", cardinality: "belongsTo", target: "Entity", primaryKey: true, required: true, onDelete: "cascade" })
    expect(db(f)["foreignKey"]).toBe("id")
  })

  it("is refused when the target has a composite key", () => {
    expect(() =>
      extract(`
export type Seat = Model<{ org: PrimaryKey<UUID>; seat: PrimaryKey<string> }>
export type Badge = Model<{ id: PrimaryKey<RelatedTo<Seat>> }>`),
    ).toThrow(/Model 'Badge': field 'id' is a primary key and a relation to 'Seat', whose primary key has 2 fields/)
  })
})

describe("children with a HasOne relation", () => {
  const DETAIL = (children: string, extra = "") => `
export type Entity = Model<{ id: UUID; name: string; detail: HasOne<Component> }, { ${children} }>
export type Component = Model<{ id: PrimaryKey<RelatedTo<Entity>>; note: string ${extra} }>`

  it("reaches the AST with create and update", () => {
    const ast = extract(DETAIL(`children: { detail: { ops: ["create", "update"] } }`))
    expect(ast.models[0]?.annotations.platform.children).toEqual({ detail: { ops: ["create", "update"] } })
  })

  it("refuses delete, naming the relation", () => {
    expect(() => extract(DETAIL(`children: { detail: { ops: ["create", "delete"] } }`))).toThrow(
      /Model "Entity": `children.detail` is a HasOne relation, so its ops are create and update, not delete\./,
    )
  })

  it("refuses max, which means nothing for one row", () => {
    expect(() => extract(DETAIL(`children: { detail: { ops: ["create"]; max: 1 } }`))).toThrow(
      /Model "Entity": `children.detail.max` does not apply to a HasOne relation: it is one row\./,
    )
  })

  it("refuses an ambiguous back reference with no via, naming both fields", () => {
    expect(() =>
      extract(DETAIL(`children: { detail: { ops: ["create"] } }`, "; other: RelatedTo<Entity>")),
    ).toThrow(/Model "Entity": `children.detail` is ambiguous: "Component" has 2 RelatedTo fields pointing at "Entity" \(id, other\)\. Name one with `via`\./)
  })

  it("accepts via to pick one", () => {
    const ast = extract(DETAIL(`children: { detail: { ops: ["create"]; via: "id" } }`, "; other: RelatedTo<Entity>"))
    expect(ast.models[0]?.annotations.platform.children).toEqual({ detail: { ops: ["create"], via: "id" } })
  })

  it("still refuses a field that is neither HasMany nor HasOne", () => {
    expect(() => extract(DETAIL(`children: { name: { ops: ["create"] } }`))).toThrow(
      /Model "Entity": `children` names "name", which is not a HasMany or HasOne relation\./,
    )
  })
})

describe("versions include and labels", () => {
  const VERSIONED = (versions: string, child = "") => `
export type Interface = Model<{ id: UUID; name: string; fields: HasMany<InterfaceField>; detail: HasOne<Detail> }, { versions: ${versions} }>
export type InterfaceField = Model<{ id: UUID; interface: RelatedTo<Interface>; label: string }${child}>
export type Detail = Model<{ id: PrimaryKey<RelatedTo<Interface>>; note: string }>`

  it("reach the AST beside drafts and keep", () => {
    const ast = extract(VERSIONED(`{ drafts: false; keep: 7; include: ["fields", "detail"]; labels: "semver" }`))
    expect(ast.models[0]?.options["versions"]).toEqual({ drafts: false, keep: 7, include: ["fields", "detail"], labels: "semver" })
  })

  it("leave plain versions as they were", () => {
    expect(extract(VERSIONED(`{ drafts: false; keep: 7 }`)).models[0]?.options["versions"]).toEqual({ drafts: false, keep: 7 })
  })

  it("refuse an include that names a field that is not a relation", () => {
    expect(() => extract(VERSIONED(`{ drafts: false; include: ["name"] }`))).toThrow(
      /Model "Interface": `versions.include` names "name", which is not a HasMany or HasOne relation of the model\./,
    )
  })

  it("refuse an include that names a field that is not there", () => {
    expect(() => extract(VERSIONED(`{ drafts: false; include: ["nope"] }`))).toThrow(
      /Model "Interface": `versions.include` names "nope", which is not a field of the model\./,
    )
  })

  it("refuse an include that names a belongsTo relation, which is not a row of the record", () => {
    const source = VERSIONED(`{ drafts: false; include: ["owner"] }`).replace("detail: HasOne<Detail>", "detail: HasOne<Detail>; owner: RelatedTo<Detail>")
    expect(() => extract(source)).toThrow(/Model "Interface": `versions.include` names "owner", which is not a HasMany or HasOne relation of the model\./)
  })

  it("refuse include while drafts are kept", () => {
    expect(() => extract(VERSIONED(`{ include: ["fields"] }`))).toThrow(
      /Model "Interface": `versions.include` cannot be used while the model keeps drafts: a draft holds no children\. Use `drafts: false`\./,
    )
  })

  it("refuse an included child with per-column read rules", () => {
    const withRules = `, { access: { read: Private; fields: { label: { read: Private } } } }`
    expect(() => extract(VERSIONED(`{ drafts: false; include: ["fields"] }`, withRules))).toThrow(
      /Model "Interface": `versions.include` names "fields", whose model "InterfaceField" has per-column read rules on `label`\. A snapshot is opaque JSONB, so the rules cannot be enforced inside it\./,
    )
  })

  describe("whose rows must be read by the record's own rule", () => {
    const WITH = (parentAccess: string, childAccess: string) => `
export type Interface = Model<{ id: UUID; name: string; fields: HasMany<InterfaceField> }, { versions: { drafts: false; include: ["fields"] }${parentAccess} }>
export type InterfaceField = Model<{ id: UUID; interface: RelatedTo<Interface>; label: string }${childAccess === "" ? "" : `, { ${childAccess} }`}>`
    const REFUSAL = /Model 'Interface': `versions\.include` names 'fields', whose model's read rule is not this model's: a version is read by whoever may read the record, so the rows it holds must be read by the same rule\. Nothing was applied\./

    it("refuses a child that has a read rule when the record has none", () => {
      expect(() => extract(WITH("", "access: { read: Private }"))).toThrow(REFUSAL)
    })

    it("refuses a record that has a read rule when the child has none", () => {
      expect(() => extract(WITH("; access: { read: Private }", ""))).toThrow(REFUSAL)
    })

    it("refuses two different rules", () => {
      expect(() => extract(WITH("; access: { read: LoggedIn }", "access: { read: Private }"))).toThrow(REFUSAL)
    })

    it("takes the same rule on both, and no rule on either", () => {
      expect(() => extract(WITH("; access: { read: Private }", "access: { read: Private }"))).not.toThrow()
      expect(() => extract(WITH("", ""))).not.toThrow()
    })
  })

  describe("whose rows' readers are decided by the record's own values", () => {
    const LINK = "RelatedTo<Person, { required: true }>"
    const COPIED = `RelatedTo<Person, { required: true; inheritFrom: "doc" }>`
    const OWNED = (docOwner: string, noteOwner: string) => `
export type Person = Model<{ id: UUID; name: string }>
export type Doc = Model<{ id: UUID; owner: ${docOwner}; title: string; notes: HasMany<Note> }, { versions: { drafts: false; include: ["notes"] }; access: { read: Owner<"owner_id"> } }>
export type Note = Model<{ id: UUID; doc: RelatedTo<Doc, { required: true }>; owner: ${noteOwner}; body: string }, { access: { read: Owner<"owner_id"> } }>`

    it("takes a column the child copies from the record's immutable one", () => {
      expect(() => extract(OWNED(`Immutable<${LINK}>`, COPIED))).not.toThrow()
    })

    it("refuses a column the child sets for itself", () => {
      expect(() => extract(OWNED(`Immutable<${LINK}>`, LINK))).toThrow(
        /Model 'Doc': `versions\.include` names 'notes', whose read rule reads column "owner_id" of each row, which is not copied from this model's "owner_id" by `inheritFrom` on the relation back to it: a version is read by whoever may read the record, so every row it holds must be readable by the same readers\. Nothing was applied\./,
      )
    })

    it("refuses a copy of a column the record may change, as every inheritFrom does", () => {
      expect(() => extract(OWNED(LINK, COPIED))).toThrow(
        /Model 'Note': field 'owner' inherits from 'doc', but 'Doc\.owner' is not immutable/,
      )
    })
  })

  it("refuse labels while drafts are kept, since a draft has no label yet", () => {
    expect(() => extract(VERSIONED(`{ labels: "semver" }`))).toThrow(
      /Model "Interface": `versions.labels` cannot be used while the model keeps drafts: a draft has no label until it is published\. Use `drafts: false`\./,
    )
  })

  it("refuse an unreadable labels value", () => {
    expect(() => extract(VERSIONED(`{ drafts: false; labels: "calver" }`))).toThrow(
      /Model "Interface": `versions.labels` is "semver"/,
    )
  })
})

describe("the route manifest", () => {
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
  const ENTITY = `
export type Entity = Model<{ id: UUID; name: string; fields: HasMany<EntityField>; detail: HasOne<Detail> }, {
  versions: { drafts: false; keep: 5; include: ["fields", "detail"]; labels: "semver" }
  children: { fields: { ops: ["create", "update", "delete"] }; detail: { ops: ["create", "update"] } }
}>
export type EntityField = Model<{ id: UUID; entity: RelatedTo<Entity>; label: string }>
export type Detail = Model<{ id: PrimaryKey<RelatedTo<Entity>>; note: string }>`
  const entry = () => manifestMaps(extract(ENTITY), config()).models["Entity"]

  it("lists a has-one child with kind, a max of one and the shared key as the link", () => {
    const detail = entry()?.children?.find((child) => child.field === "detail")
    expect(detail).toEqual({ field: "detail", kind: "hasOne", table: "detail", schema: "public", foreign_key: ["id"], references: ["id"], ops: ["create", "update"], max: 1 })
  })

  it("says kind hasMany on a list child", () => {
    expect(entry()?.children?.find((child) => child.field === "fields")).toMatchObject({ kind: "hasMany", max: 50 })
  })

  it("carries the versions labels and include for the server to route", () => {
    expect(entry()).toMatchObject({ versions: true, versions_labels: "semver", versions_include: ["fields", "detail"] })
  })

  it("leaves them out of a model that sets neither", () => {
    const plain = manifestMaps(extract(`export type Doc = Model<{ id: UUID }, { versions: { drafts: false } }>`), config()).models["Doc"]
    expect(plain).toMatchObject({ versions: true })
    expect(plain).not.toHaveProperty("versions_labels")
    expect(plain).not.toHaveProperty("versions_include")
  })
})
