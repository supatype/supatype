import { describe, expect, it } from "vitest"
import { generateClientAugmentation } from "@supatype/schema-extract/augmentation-generator"

// `supatype.nested(table)` types each child row from the generated `SupatypeChildren`: the child's
// table, whether it is a list or one row, what may be done to it, and the link column back to the
// parent, which the route fills and a child row therefore never carries.

const link = (target: string, column: string): Record<string, unknown> => ({
  kind: "relation",
  cardinality: "belongsTo",
  target,
  required: true,
  annotations: { db: { foreignKey: column } },
})

const interfaceModel = (children: Record<string, unknown> | undefined): Record<string, unknown> => ({
  name: "Interface",
  fields: {
    id: { kind: "uuid", required: true, primaryKey: true },
    fields: { kind: "relation", cardinality: "hasMany", target: "InterfaceField" },
    detail: { kind: "relation", cardinality: "hasOne", target: "InterfaceDetail" },
  },
  annotations: { db: { tableName: "interface", indexes: [] }, ...(children !== undefined && { platform: { children } }) },
})

const field = {
  name: "InterfaceField",
  fields: { id: { kind: "uuid", required: true, primaryKey: true }, interface: link("Interface", "interface_id") },
  annotations: { db: { tableName: "interface_field", indexes: [] } },
}

const detail = {
  name: "InterfaceDetail",
  fields: { id: { kind: "uuid", required: true, primaryKey: true }, interface: link("Interface", "interface_id") },
  annotations: { db: { tableName: "interface_detail", indexes: [] } },
}

describe("SupatypeChildren", () => {
  it("lists each declared relation with its child table, kind, ops and back reference", () => {
    const ast = { models: [interfaceModel({ fields: { ops: ["create", "update", "delete"] }, detail: { ops: ["create", "update"] } }), field, detail] }
    const out = generateClientAugmentation(ast)
    expect(out).toContain("interface SupatypeChildren {")
    expect(out).toContain('fields: { table: "interface_field"; kind: "hasMany"; ops: "create" | "update" | "delete"; omit: "interface_id" }')
    expect(out).toContain('detail: { table: "interface_detail"; kind: "hasOne"; ops: "create" | "update"; omit: "interface_id" }')
  })

  it("leaves the map out when no model declares children", () => {
    const out = generateClientAugmentation({ models: [interfaceModel(undefined), field, detail] })
    expect(out).not.toContain("SupatypeChildren")
  })
})
