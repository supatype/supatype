import { afterEach, describe, expect, it, vi } from "vitest"
import { readModelDetails, type ModelDetailsDocument } from "../src/model-details.js"

/** What `supatype/generated/models.ts` holds, written as the generator writes it. */
const DOCUMENT = {
  version: 1,
  models: [
    {
      name: "Post",
      tableName: "posts",
      label: "Post",
      labelPlural: "Posts",
      primaryKey: ["id"],
      listColumns: ["title"],
      searchFields: ["title"],
      defaultSort: { field: "created_at", direction: "desc" },
      singleton: false,
      primaryKeyTyped: false,
      fields: [
        { name: "id", label: "Id", widget: "uuid", required: true, readOnly: false, localized: false, showInList: false, filterable: true, sortable: true },
        {
          name: "title", label: "Title", widget: "text", required: true, readOnly: false, localized: false,
          showInList: true, filterable: true, sortable: true, validation: { maxLength: 120 },
        },
        {
          name: "kind", label: "Kind", widget: "select", required: false, readOnly: false, localized: false,
          showInList: true, filterable: true, sortable: false, options: { values: ["news", "guide"] },
        },
      ],
    },
    {
      name: "Tag", tableName: "tags", label: "Tag", labelPlural: "Tags", primaryKey: ["id"], listColumns: [],
      searchFields: [], defaultSort: null, singleton: false, primaryKeyTyped: true, fields: [],
    },
  ],
} as const

function read(input: unknown): ReturnType<typeof readModelDetails> {
  return readModelDetails(input)
}

function lookupOf(input: unknown) {
  const reading = read(input)
  if (!reading.ok) throw new Error(reading.message)
  return reading.lookup
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("readModelDetails on a good document", () => {
  it("looks a model up by table and a field by name", () => {
    const lookup = lookupOf(DOCUMENT)
    expect(lookup.model("posts")?.label).toBe("Post")
    expect(lookup.field("posts", "title")?.validation).toEqual({ maxLength: 120 })
    expect(lookup.field("posts", "kind")?.options).toEqual({ values: ["news", "guide"] })
    expect(lookup.models.map((m) => m.tableName)).toEqual(["posts", "tags"])
  })

  it("carries whether the caller types the key", () => {
    const lookup = lookupOf(DOCUMENT)
    expect(lookup.model("posts")?.primaryKeyTyped).toBe(false)
    expect(lookup.model("tags")?.primaryKeyTyped).toBe(true)
  })

  it("carries a model's children, and nothing for one that has none", () => {
    const children = [{ field: "tags", ops: ["create", "update", "delete"], max: 20 }]
    const lookup = lookupOf({ ...DOCUMENT, models: [{ ...DOCUMENT.models[0], children }, DOCUMENT.models[1]] })
    expect(lookup.model("posts")?.children).toEqual([{ ...children[0], kind: "hasMany" }])
    expect(Object.isFrozen(lookup.model("posts")?.children)).toBe(true)
    expect(lookup.model("tags") !== undefined && "children" in (lookup.model("tags") ?? {})).toBe(false)
  })

  it("carries a field the model marks immutable, and leaves the key out for any other", () => {
    const fields = [
      { name: "a", label: "A", widget: "text", immutable: true },
      { name: "b", label: "B", widget: "text", immutable: false },
      { name: "c", label: "C", widget: "text", immutable: "yes" },
      { name: "d", label: "D", widget: "text" },
    ]
    const lookup = lookupOf({ ...DOCUMENT, models: [{ ...DOCUMENT.models[0], fields }] })
    expect(lookup.field("posts", "a")?.immutable).toBe(true)
    for (const name of ["b", "c", "d"]) expect(lookup.field("posts", name) !== undefined && "immutable" in (lookup.field("posts", name) ?? {})).toBe(false)
  })

  it("reads the kind of a child, and takes one with none as a has-many, as documents written before has-one children are", () => {
    const children = [
      { field: "tags", kind: "hasMany", ops: ["create"], max: 20 },
      { field: "detail", kind: "hasOne", ops: ["create", "update"], max: 1 },
      { field: "old", ops: ["create"], max: 5 },
      { field: "odd", kind: "belongsTo", ops: ["create"], max: 5 },
    ]
    const lookup = lookupOf({ ...DOCUMENT, models: [{ ...DOCUMENT.models[0], children }] })
    expect(lookup.model("posts")?.children?.map((child) => [child.field, child.kind])).toEqual([
      ["tags", "hasMany"],
      ["detail", "hasOne"],
      ["old", "hasMany"],
      ["odd", "hasMany"],
    ])
  })

  it("carries the link a child names with via, and drops a via that is not text", () => {
    const children = [
      { field: "a", ops: ["create"], max: 5, via: "reviewer" },
      { field: "b", ops: ["create"], max: 5, via: 3 },
      { field: "c", ops: ["create"], max: 5, via: "" },
    ]
    const lookup = lookupOf({ ...DOCUMENT, models: [{ ...DOCUMENT.models[0], children }] })
    expect(lookup.model("posts")?.children).toEqual([
      { field: "a", kind: "hasMany", ops: ["create"], max: 5, via: "reviewer" },
      { field: "b", kind: "hasMany", ops: ["create"], max: 5 },
      { field: "c", kind: "hasMany", ops: ["create"], max: 5 },
    ])
  })

  it("carries what a model's versions hold, and nothing for a model with none", () => {
    const versions = { drafts: false, labels: "semver", include: ["detail", "fields"] }
    const lookup = lookupOf({ ...DOCUMENT, models: [{ ...DOCUMENT.models[0], versions }, DOCUMENT.models[1]] })
    expect(lookup.model("posts")?.versions).toEqual(versions)
    expect(Object.isFrozen(lookup.model("posts")?.versions?.include)).toBe(true)
    expect(lookup.model("tags") !== undefined && "versions" in (lookup.model("tags") ?? {})).toBe(false)
  })

  it("reads versions without labels or include as drafts alone, and skips what is not an object", () => {
    const one = lookupOf({ ...DOCUMENT, models: [{ ...DOCUMENT.models[0], versions: { drafts: true, labels: "calver", include: [3] } }] })
    expect(one.model("posts")?.versions).toEqual({ drafts: true })
    const two = lookupOf({ ...DOCUMENT, models: [{ ...DOCUMENT.models[0], versions: true }] })
    expect(two.model("posts") !== undefined && "versions" in (two.model("posts") ?? {})).toBe(false)
  })

  it("skips a child it cannot read: no field, an unknown op or no max", () => {
    const children = [
      { field: "", ops: ["create"], max: 5 },
      { field: "a", ops: ["publish"], max: 5 },
      { field: "b", ops: ["create"] },
      { field: "c", ops: ["create", "publish"], max: 9 },
    ]
    const lookup = lookupOf({ ...DOCUMENT, models: [{ ...DOCUMENT.models[0], children }] })
    expect(lookup.model("posts")?.children).toEqual([{ field: "c", kind: "hasMany", ops: ["create"], max: 9 }])
  })

  it("answers undefined for a table or field it does not hold", () => {
    const lookup = lookupOf(DOCUMENT)
    expect(lookup.model("nope")).toBeUndefined()
    expect(lookup.field("posts", "nope")).toBeUndefined()
    expect(lookup.field("nope", "title")).toBeUndefined()
  })

  it("is frozen all the way down", () => {
    const lookup = lookupOf(DOCUMENT)
    const post = lookup.model("posts")
    expect(Object.isFrozen(lookup)).toBe(true)
    expect(Object.isFrozen(lookup.models)).toBe(true)
    expect(Object.isFrozen(post)).toBe(true)
    expect(Object.isFrozen(post?.fields)).toBe(true)
    expect(Object.isFrozen(lookup.field("posts", "title")?.validation)).toBe(true)
  })

  it("carries the link columns of a relation to a composite-key model, and nothing else in them", () => {
    const document = {
      ...DOCUMENT,
      models: [
        {
          ...DOCUMENT.models[0],
          fields: [
            {
              name: "membership", label: "Membership", widget: "relation", required: false, readOnly: false, localized: false,
              showInList: true, filterable: false, sortable: false,
              options: {
                target: "memberships", cardinality: "belongsTo",
                keyColumns: [{ column: "org", references: "org", shared: true, leaked: "x" }],
                localKeys: ["a"], foreignKeys: ["b", "c"],
              },
            },
          ],
        },
      ],
    }
    const options = lookupOf(document).field("posts", "membership")?.options
    expect(options).toEqual({
      target: "memberships", cardinality: "belongsTo",
      keyColumns: [{ column: "org", references: "org", shared: true }],
      localKeys: ["a"], foreignKeys: ["b", "c"],
    })
    expect(Object.isFrozen(options?.keyColumns)).toBe(true)
    expect(Object.isFrozen(options?.keyColumns?.[0])).toBe(true)
  })

  it("drops a key columns list with an entry it cannot use, and keeps the rest of the options", () => {
    const field = (keyColumns: unknown) => ({
      name: "membership", label: "Membership", widget: "relation", required: false, readOnly: false, localized: false,
      showInList: true, filterable: false, sortable: false, options: { target: "memberships", keyColumns },
    })
    const document = { ...DOCUMENT, models: [{ ...DOCUMENT.models[0], fields: [field([{ column: "seat" }])] }] }
    expect(lookupOf(document).field("posts", "membership")?.options).toEqual({ target: "memberships" })
  })

  it("does not freeze or change the document it was given", () => {
    const given = structuredClone(DOCUMENT)
    lookupOf(given)
    expect(Object.isFrozen(given)).toBe(false)
    expect(given).toEqual(DOCUMENT)
  })

  it("accepts the generated const as the document type", () => {
    const typed: ModelDetailsDocument = DOCUMENT
    expect(typed.version).toBe(1)
  })

  it("drops keys it does not know, at every level", () => {
    const withExtras = {
      ...DOCUMENT,
      models: DOCUMENT.models.map((m) => ({
        ...m,
        adminRoles: ["x"],
        fields: m.fields.map((f) => ({ ...f, secret: "x" })),
      })),
    }
    const lookup = lookupOf(withExtras)
    expect(lookup.model("posts")).not.toHaveProperty("adminRoles")
    expect(lookup.field("posts", "title")).not.toHaveProperty("secret")
  })
})

describe("readModelDetails on a document it cannot use", () => {
  it("says missing for nothing at all, without a console message", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    for (const input of [undefined, null]) {
      const reading = read(input)
      expect(reading.ok).toBe(false)
      if (!reading.ok) {
        expect(reading.reason).toBe("missing")
        expect(reading.message).toContain("SupatypeProvider")
      }
    }
    expect(warn).not.toHaveBeenCalled()
  })

  it("says malformed for what is not a document", () => {
    for (const input of ["x", 3, [], { version: 1 }, { version: 1, models: "x" }]) {
      const reading = read(input)
      expect(reading.ok).toBe(false)
      if (!reading.ok) expect(reading.reason).toBe("malformed")
    }
  })

  it("ignores a version it does not know, and says once, naming the fix", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const reading = read({ version: 42, models: DOCUMENT.models })
    expect(reading.ok).toBe(false)
    if (!reading.ok) {
      expect(reading.reason).toBe("unsupported-version")
      expect(reading.message).toMatch(/upgrade/i)
      expect(reading.message).toContain("supatype generate")
    }
    read({ version: 42, models: DOCUMENT.models })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain("supatype generate")
  })
})

describe("readModelDetails on malformed parts", () => {
  function models(...entries: unknown[]): unknown {
    return { version: 1, models: entries }
  }
  const post = DOCUMENT.models[0]

  it("skips a model that is not an object or lacks a required key", () => {
    const { tableName: _t, ...noTable } = post
    const { primaryKey: _p, ...noKey } = post
    const lookup = lookupOf(models(null, "x", 4, [], noTable, noKey, { ...post, primaryKey: [] }, { ...post, fields: "x" }, post))
    expect(lookup.models.map((m) => m.tableName)).toEqual(["posts"])
  })

  it("skips a field that is not an object, or lacks its name, label or a known input type", () => {
    const fields = [null, 1, "x", { label: "L", widget: "text" }, { name: "a", widget: "text" }, { name: "b", label: "B", widget: "nonsense" }, post.fields[0]]
    const lookup = lookupOf(models({ ...post, fields }))
    expect(lookup.model("posts")?.fields.map((f) => f.name)).toEqual(["id"])
  })

  it("drops a flag, list, sort, option or bound of the wrong type and keeps the field", () => {
    const field = {
      name: "f", label: "F", widget: "select", required: "yes", options: { values: ["a", 2], bucket: "b", target: 4 },
      validation: { maxLength: "9", minLength: 2 },
    }
    const lookup = lookupOf(models({ ...post, listColumns: "x", searchFields: [1], defaultSort: { field: 1 }, singleton: 1, primaryKeyTyped: 1, fields: [field] }))
    expect(lookup.model("posts")).toMatchObject({ listColumns: [], searchFields: [], defaultSort: null, singleton: false, primaryKeyTyped: false })
    expect(lookup.field("posts", "f")).toMatchObject({ required: false, options: { bucket: "b" }, validation: { minLength: 2 } })
  })

  it("skips block types that are not objects or lack a name, label or fields list", () => {
    const blocks = { name: "s", label: "S", widget: "blocks", options: { blockTypes: [null, { name: "n" }, { name: "ok", label: "Ok", fields: [null, post.fields[0]] }] } }
    const lookup = lookupOf(models({ ...post, fields: [blocks] }))
    const types = lookup.field("posts", "s")?.options?.blockTypes
    expect(types?.map((t) => [t.name, t.fields.map((f) => f.name)])).toEqual([["ok", ["id"]]])
  })

  it("skips a model whose label or plural label is missing, empty, null or not text", () => {
    const { label: _label, ...noLabel } = post
    const lookup = lookupOf(
      models(
        { ...post, tableName: "a", label: null },
        { ...post, tableName: "b", labelPlural: null },
        { ...post, tableName: "c", label: 4 },
        { ...post, tableName: "d", labelPlural: undefined },
        { ...noLabel, tableName: "e" },
        { ...post, tableName: "g", label: "" },
        { ...post, tableName: "f" },
      ),
    )
    expect(lookup.models.map((m) => m.tableName)).toEqual(["f"])
  })

  it("keeps the first of two models for one table", () => {
    const lookup = lookupOf(models(post, { ...post, label: "Second" }))
    expect(lookup.model("posts")?.label).toBe("Post")
  })
})
