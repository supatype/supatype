import { describe, expect, it } from "vitest"
import { backReferences, childEntries, childKindOf, isModelMap, manifestModels, readChild } from "../src/index.js"

const INTERFACE = {
  name: "Interface",
  fields: {
    id: { kind: "uuid", primaryKey: true },
    fields: { kind: "relation", cardinality: "hasMany", target: "InterfaceField" },
    detail: { kind: "relation", cardinality: "hasOne", target: "InterfaceDetail" },
    owner: { kind: "relation", cardinality: "belongsTo", target: "Team" },
  },
  options: { versions: { drafts: false, include: ["fields", 7], labels: "semver" } },
  annotations: {
    platform: {
      children: {
        fields: { ops: ["create", "update", "delete", "rename"], max: 10 },
        detail: { ops: ["create", "update"] },
        missing: { ops: ["create"] },
      },
    },
  },
}

const FIELD = {
  name: "InterfaceField",
  fields: {
    id: { kind: "uuid", primaryKey: true },
    interface: { kind: "relation", cardinality: "belongsTo", target: "Interface" },
    copiedFrom: { kind: "relation", cardinality: "belongsTo", target: "Interface" },
  },
  annotations: { db: { tableName: "interface_fields" } },
}

const DETAIL = {
  name: "InterfaceDetail",
  fields: { id: { kind: "uuid" }, parent: { kind: "relation", cardinality: "belongsTo", target: "Interface" } },
}

const AST = { models: [INTERFACE, FIELD, DETAIL, { name: "Team", fields: { id: { kind: "uuid" } } }] }

describe("readChild", () => {
  it("keeps only the child operations, and max and via only when written", () => {
    expect(readChild({ ops: ["create", "rename", 3], max: 4, via: "interface" })).toEqual({ ops: ["create"], max: 4, via: "interface" })
    expect(readChild({ ops: "create" })).toEqual({ ops: [] })
    expect(readChild(undefined)).toEqual({ ops: [] })
  })
})

describe("backReferences and childKindOf", () => {
  it("lists every child relation pointing back at the parent, in declaration order", () => {
    expect(backReferences(FIELD, "Interface")).toEqual(["interface", "copiedFrom"])
    expect(backReferences(FIELD, "Team")).toEqual([])
  })

  it("reads a list or a detail row, and nothing for any other relation", () => {
    expect(childKindOf(INTERFACE, "fields")).toBe("hasMany")
    expect(childKindOf(INTERFACE, "detail")).toBe("hasOne")
    expect(childKindOf(INTERFACE, "owner")).toBeUndefined()
    expect(childKindOf(INTERFACE, "nothing")).toBeUndefined()
  })
})

describe("childEntries", () => {
  it("lists each servable child with its table, schema, foreign key and cap, and skips one with no child model", () => {
    expect(childEntries(AST.models, INTERFACE, "app")).toEqual([
      {
        field: "fields",
        kind: "hasMany",
        table: "interface_fields",
        schema: "app",
        foreign_key: ["interface_id"],
        references: ["id"],
        ops: ["create", "update", "delete"],
        max: 10,
      },
      {
        field: "detail",
        kind: "hasOne",
        table: "interface_detail",
        schema: "app",
        foreign_key: ["parent_id"],
        references: ["id"],
        ops: ["create", "update"],
        max: 1,
      },
    ])
  })

  it("follows via to the named back reference", () => {
    const parent = { ...INTERFACE, annotations: { platform: { children: { fields: { ops: ["create"], via: "copiedFrom" } } } } }
    expect(childEntries(AST.models, parent, "public")[0]).toMatchObject({ foreign_key: ["copied_from_id"], max: 50 })
  })

  it("is empty for a model that declares no children", () => {
    expect(childEntries(AST.models, FIELD, "public")).toEqual([])
  })
})

describe("manifestModels with children and versions options", () => {
  it("carries the children under the schema it is given, defaulting to public", () => {
    expect(manifestModels(AST, "app")["Interface"]?.children?.map((child) => child.schema)).toEqual(["app", "app"])
    expect(manifestModels(AST)["Interface"]?.children?.[0]?.schema).toBe("public")
    expect(manifestModels(AST)["InterfaceField"]).not.toHaveProperty("children")
  })

  it("carries the version labels and the included relations, only when declared", () => {
    const models = manifestModels(AST)
    expect(models["Interface"]).toMatchObject({ versions: true, versions_labels: "semver", versions_include: ["fields"] })
    expect(models["InterfaceField"]).not.toHaveProperty("versions_include")
    expect(isModelMap(models)).toBe(true)
  })
})
