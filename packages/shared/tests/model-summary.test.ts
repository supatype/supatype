import { describe, expect, it } from "vitest"
import { isModelMap, manifestModels } from "../src/index.js"
import { manifestModels as fromSubpath } from "../src/model-summary.js"

const AST = {
  models: [
    {
      name: "PlacesOfInterest",
      fields: {
        id: { kind: "uuid", required: true },
        title: { kind: "text", required: true },
        team: { kind: "relation", cardinality: "belongsTo", target: "Team", required: true },
        posts: { kind: "relation", cardinality: "hasMany", target: "Post" },
      },
      options: { label: "Place of Interest" },
    },
    { name: "Team", fields: { id: { kind: "uuid" } }, annotations: { db: { tableName: "teams" } } },
    {
      name: "Membership",
      fields: {
        orgId: { kind: "uuid", primaryKey: true },
        userId: { kind: "uuid", primaryKey: true },
      },
    },
    {
      name: "Article",
      fields: { id: { kind: "uuid" }, stamps: { kind: "timestamps" } },
      options: { versions: { drafts: true } },
    },
    { name: "Snapshot", fields: { id: { kind: "uuid" } }, options: { versions: { drafts: false, keep: 5 } } },
    { name: "", fields: {} },
  ],
}

describe("manifestModels", () => {
  it("is exported from the model-summary module and the index alike", () => {
    expect(fromSubpath).toBe(manifestModels)
  })

  it("records a stated label and leaves the key off when there is none", () => {
    const models = manifestModels(AST)
    expect(models["PlacesOfInterest"]?.label).toBe("Place of Interest")
    expect(models["Team"]).not.toHaveProperty("label")
  })

  it("records the table only when it differs from the model name, snake cased when unstated", () => {
    const models = manifestModels(AST)
    expect(models["Team"]?.table).toBe("teams")
    expect(models["PlacesOfInterest"]?.table).toBe("places_of_interest")
  })

  it("records a composite primary key as every column, and leaves the default id off", () => {
    const models = manifestModels(AST)
    expect(models["Membership"]?.primaryKey).toEqual(["orgId", "userId"])
    expect(models["Team"]).not.toHaveProperty("primaryKey")
  })

  it("marks drafts only where the model keeps them, and versions wherever declared", () => {
    const models = manifestModels(AST)
    expect(models["Article"]).toMatchObject({ drafts: true, versions: true })
    expect(models["Snapshot"]?.versions).toBe(true)
    expect(models["Snapshot"]).not.toHaveProperty("drafts")
    expect(models["Team"]).not.toHaveProperty("versions")
  })

  it("expands a composite field and a relation into the columns they occupy", () => {
    const names = manifestModels(AST)["Article"]?.fields?.map((f) => f.name)
    expect(names).toEqual(["id", "created_at", "updated_at"])
    const place = manifestModels(AST)["PlacesOfInterest"]?.fields
    expect(place?.map((f) => f.name)).toEqual(["id", "title", "team_id"])
    expect(place?.find((f) => f.name === "team_id")).toMatchObject({ type: "relation", required: true })
  })

  it("skips a model with no name and yields a map the manifest accepts", () => {
    const models = manifestModels(AST)
    expect(Object.keys(models)).not.toContain("")
    expect(isModelMap(models)).toBe(true)
    expect(manifestModels("not an ast")).toEqual({})
  })
})
