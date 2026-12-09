import { describe, expect, it } from "vitest"
import type { FieldConfig } from "../src/config.js"
import { diffLinks, isManyToMany, junctionOf, linkIds } from "../src/lib/junction-links.js"
import { testField, testModel } from "./support.js"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { normalizeAdminConfig } from "../src/lib/normalize-admin-config.js"

/** Where a many-to-many field's links are stored, read from the admin config. */

function manyToMany(name: string, options: Record<string, unknown>): FieldConfig {
  return testField({ name, widget: "multirelation", options: { cardinality: "manyToMany", ...options } })
}

const POST = testModel({ name: "post", tableName: "post", primaryKey: "id", fields: [testField({ name: "id" })] })
const TAG = testModel({ name: "tag", tableName: "tag", primaryKey: "slug", fields: [testField({ name: "slug" })] })
const SEAT = testModel({ name: "seat", tableName: "seat", primaryKey: "org", primaryKeyColumns: ["org", "no"], fields: [] })

describe("junctionOf", () => {
  it("reads the single columns of each side", () => {
    const field = manyToMany("tags", { target: "tag", junctionTable: "post_tag", localKey: "post_id", foreignKey: "tag_id" })
    const found = junctionOf([POST, TAG], POST, field)
    expect(found?.table).toBe("post_tag")
    expect(found?.ownerColumns).toEqual(["post_id"])
    expect(found?.targetColumns).toEqual(["tag_id"])
  })

  it("reads one column per key field where a side has a composite key", () => {
    const field = manyToMany("seats", { target: "seat", junctionTable: "post_seat", localKey: "post_id", foreignKeys: ["seat_org", "seat_no"] })
    expect(junctionOf([POST, SEAT], POST, field)?.targetColumns).toEqual(["seat_org", "seat_no"])
  })

  it("settles nothing when the columns do not match the key", () => {
    const field = manyToMany("seats", { target: "seat", junctionTable: "post_seat", localKey: "post_id", foreignKey: "seat_org" })
    expect(junctionOf([POST, SEAT], POST, field)).toBeUndefined()
  })

  it("settles nothing without a junction table or a target model", () => {
    expect(junctionOf([POST, TAG], POST, manyToMany("tags", { target: "tag", localKey: "a", foreignKey: "b" }))).toBeUndefined()
    expect(junctionOf([POST], POST, manyToMany("tags", { target: "tag", junctionTable: "j", localKey: "a", foreignKey: "b" }))).toBeUndefined()
  })

  it("is not about a has-many field or a single relation", () => {
    expect(isManyToMany(testField({ name: "x", widget: "multirelation", options: { cardinality: "hasMany" } }))).toBe(false)
    expect(isManyToMany(testField({ name: "x", widget: "relation" }))).toBe(false)
  })

  it("links a model to itself through two columns of the junction", () => {
    const related = manyToMany("related", { target: "post", junctionTable: "post_related", localKey: "post_id", foreignKey: "related_id" })
    const found = junctionOf([POST], POST, related)
    expect(found?.ownerColumns).toEqual(["post_id"])
    expect(found?.targetColumns).toEqual(["related_id"])
  })
})

describe("both sides of the engine's own config", () => {
  // Through the mapping Studio applies to the config it fetches, so this is what Studio sees.
  const config = normalizeAdminConfig(JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/admin-config.json", import.meta.url)), "utf8")))
  const post = config.models.find((m) => m.name === "post")
  const tag = config.models.find((m) => m.name === "tag")

  it("finds the junction from the post side and from the tag side", () => {
    const forward = post?.fields.find((f) => f.name === "tags")
    const reverse = tag?.fields.find((f) => f.name === "posts")
    if (post === undefined || tag === undefined || forward === undefined || reverse === undefined) throw new Error("fixture lost post.tags or tag.posts")
    expect(junctionOf(config.models, post, forward)).toMatchObject({ table: "post_tag", ownerColumns: ["post_id"], targetColumns: ["tag_id"] })
    expect(junctionOf(config.models, tag, reverse)).toMatchObject({ table: "post_tag", ownerColumns: ["tag_id"], targetColumns: ["post_id"] })
  })
})

describe("diffLinks", () => {
  it("names the removed and the added, and leaves the kept", () => {
    expect(diffLinks(["a", "b"], ["b", "c"])).toEqual({ removed: ["a"], added: ["c"] })
  })

  it("is empty for the same links in another order", () => {
    expect(diffLinks(["a", "b"], ["b", "a"])).toEqual({ removed: [], added: [] })
  })

  it("reads a value that is not a list as no links", () => {
    expect(linkIds(undefined)).toEqual([])
    expect(linkIds([1, "b"])).toEqual(["1", "b"])
  })
})
