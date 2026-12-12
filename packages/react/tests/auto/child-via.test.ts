import { describe, expect, it } from "vitest"
import type { ModelChildDetails, ModelFieldDetails } from "@supatype/common/model-details"
import { childRelations } from "../../src/auto/form/child-rows.js"
import { testField, testModel } from "./support.js"

// A child with two links back to its parent (a task that has both an owner and a reviewer on the
// same project) is only editable when the model's `children` names which link is the relation's.

const link = (name: string, column: string): ModelFieldDetails =>
  testField({ name, label: name, widget: "relation", options: { target: "project", cardinality: "belongsTo", foreignKey: column } })

const TASK = testModel({
  name: "Task",
  tableName: "task",
  fields: [testField({ name: "id", widget: "uuid" }), link("owner", "owner_id"), link("reviewer", "reviewer_id"), testField({ name: "title", widget: "text" })],
})

const projectWith = (child: Partial<ModelChildDetails>) =>
  testModel({
    name: "Project",
    tableName: "project",
    fields: [testField({ name: "id", widget: "uuid" }), testField({ name: "tasks", widget: "multirelation", options: { target: "task", cardinality: "hasMany" } })],
    children: [{ field: "tasks", kind: "hasMany", ops: ["create"], max: 5, ...child }],
  })

const relationsOf = (project: ReturnType<typeof projectWith>) => childRelations(project, [project, TASK])

describe("child relations with more than one link back", () => {
  it("are left out when the model names no via", () => {
    expect(Object.keys(relationsOf(projectWith({})))).toEqual([])
  })

  it("are editable through the link via names, which the row then leaves out", () => {
    const relation = relationsOf(projectWith({ via: "reviewer" }))["tasks"]
    expect(relation?.link.name).toBe("reviewer")
    expect(relation?.linkColumn).toBe("reviewer_id")
    expect(relation?.columns.map((column) => column.name)).toEqual(["owner", "title"])
  })

  it("stay out when via names a field that is not a link back", () => {
    expect(Object.keys(relationsOf(projectWith({ via: "title" })))).toEqual([])
  })
})
