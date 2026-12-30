/**
 * The model details a project's app can read: the engine's admin document cut down to what a form
 * or a table needs to draw a model, and the `models.ts` that carries it.
 *
 * The cut is an allow-list because the admin document also holds things an app has no business
 * seeing (who may open Studio, the project's name, bucket names, publishing settings, hooks). A
 * key the engine adds later must stay out until someone names it here, so these tests give every
 * object in the input a key nothing knows and look for it in the output.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { modelLabels } from "@supatype/shared"
import ts from "typescript"
import { afterEach, describe, expect, it } from "vitest"
import type { ModelDetailsDocument } from "@supatype/common"
import { finishAdminDocument, type EngineAdminDocument } from "../src/admin-document.js"
import { modelDetailsDocument } from "@supatype/schema-extract/model-details"
import { generateProjectModels } from "@supatype/schema-extract/models-generator"
import { projectOutputPaths, writeAstDerivedOutputs } from "../src/type-generation.js"
import {
  COVERED_WIDGETS,
  ENGINE_ADMIN_DOCUMENT,
  ENGINE_MODELS,
  POST,
  PRIVATE_VALUES,
  withExtraKeys,
} from "./fixtures/model-details-admin.js"

/** Type name, then the words an app shows for one record and for many when the project set none. */
const DERIVED_LABELS: ReadonlyArray<readonly [name: string, label: string, labelPlural: string]> = [
  ["Post", "Post", "Posts"],
  ["BlogPost", "Blog Post", "Blog Posts"],
  ["blog_post", "Blog post", "Blog posts"],
  ["ChildEducationExperience", "Child Education Experience", "Child Education Experiences"],
  ["Places", "Place", "Places"],
  ["Children", "Child", "Children"],
  ["Person", "Person", "People"],
  ["Category", "Category", "Categories"],
  ["SiteData", "Site Data", "Site Data"],
  ["CustomerFeedback", "Customer Feedback", "Customer Feedback"],
]

const MODEL_KEYS = [
  "name", "tableName", "label", "labelPlural", "primaryKey", "listColumns", "searchFields", "defaultSort",
  "singleton", "primaryKeyTyped", "fields",
]
const FIELD_KEYS = [
  "name", "label", "widget", "required", "readOnly", "immutable", "localized", "showInList", "filterable", "sortable",
  "options", "validation",
]
const OPTION_KEYS = [
  "target", "cardinality", "foreignKey", "junctionTable", "localKey", "keyColumns", "localKeys", "foreignKeys", "values", "bucket", "currency", "step",
  "dimensions", "from", "sources", "multiline", "template", "studioTimestampDefault", "displayField", "blockTypes",
]
const VALIDATION_KEYS = ["maxLength", "minLength", "maxItems", "minItems", "min", "max"]
const BLOCK_KEYS = ["name", "label", "icon", "fields"]
const SORT_KEYS = ["field", "direction"]

function modelNamed(doc: ModelDetailsDocument, name: string): ModelDetailsDocument["models"][number] {
  const found = doc.models.find((m) => m.name === name)
  if (found === undefined) throw new Error(`no model ${name}`)
  return found
}

function fieldNamed(doc: ModelDetailsDocument, model: string, name: string): ModelDetailsDocument["models"][number]["fields"][number] {
  const found = modelNamed(doc, model).fields.find((f) => f.name === name)
  if (found === undefined) throw new Error(`no field ${name}`)
  return found
}

describe("modelDetailsDocument children", () => {
  const astWith = (children: Record<string, unknown>): unknown => ({
    models: [{ name: "Post", annotations: { platform: { children } } }, { name: "SiteSettings", annotations: { platform: {} } }],
  })

  it("carries the relations a model declares, with the default max of 50 filled in", () => {
    const doc = modelDetailsDocument(ENGINE_ADMIN_DOCUMENT, astWith({ comments: { ops: ["create", "update"] }, tags: { ops: ["create"], max: 7 } }))
    expect(modelNamed(doc, "Post").children).toEqual([
      { field: "comments", kind: "hasMany", ops: ["create", "update"], max: 50 },
      { field: "tags", kind: "hasMany", ops: ["create"], max: 7 },
    ])
  })

  it("says hasOne for a HasOne relation, with a max of one", () => {
    const ast = {
      models: [{ name: "Post", fields: { detail: { kind: "relation", cardinality: "hasOne", target: "Detail" } }, annotations: { platform: { children: { detail: { ops: ["create", "update"] } } } } }],
    }
    expect(modelNamed(modelDetailsDocument(ENGINE_ADMIN_DOCUMENT, ast), "Post").children).toEqual([
      { field: "detail", kind: "hasOne", ops: ["create", "update"], max: 1 },
    ])
  })

  it("writes the via a relation declares, and nothing for one that declares none", () => {
    const doc = modelDetailsDocument(ENGINE_ADMIN_DOCUMENT, astWith({ tasks: { ops: ["create"], via: "reviewer" }, tags: { ops: ["create"] } }))
    expect(modelNamed(doc, "Post").children).toEqual([
      { field: "tasks", kind: "hasMany", ops: ["create"], max: 50, via: "reviewer" },
      { field: "tags", kind: "hasMany", ops: ["create"], max: 50 },
    ])
  })

  it("carries the versions a model declares: drafts, labels and the relations included", () => {
    const post = (versions: unknown): unknown => ({ models: [{ name: "Post", options: { versions }, annotations: { platform: {} } }] })
    const declared = { drafts: false, keep: 5, include: ["fields"], labels: "semver" }
    expect(modelNamed(modelDetailsDocument(ENGINE_ADMIN_DOCUMENT, post(declared)), "Post").versions).toEqual({ drafts: false, labels: "semver", include: ["fields"] })
    expect(modelNamed(modelDetailsDocument(ENGINE_ADMIN_DOCUMENT, post(true)), "Post").versions).toEqual({ drafts: true })
    expect("versions" in modelNamed(modelDetailsDocument(ENGINE_ADMIN_DOCUMENT, post(undefined)), "Post")).toBe(false)
  })

  it("leaves the key out for a model that declares none, and for a caller with no AST", () => {
    const doc = modelDetailsDocument(ENGINE_ADMIN_DOCUMENT, astWith({ comments: { ops: ["create"] } }))
    expect("children" in modelNamed(doc, "SiteSettings")).toBe(false)
    expect("children" in modelNamed(modelDetailsDocument(ENGINE_ADMIN_DOCUMENT), "Post")).toBe(false)
    expect(modelDetailsDocument(ENGINE_ADMIN_DOCUMENT, astWith({}))).toEqual(modelDetailsDocument(ENGINE_ADMIN_DOCUMENT))
  })
})

describe("modelDetailsDocument", () => {
  const doc = modelDetailsDocument(ENGINE_ADMIN_DOCUMENT)

  it("is versioned and lists every model in the engine's order", () => {
    expect(doc.version).toBe(1)
    expect(doc.models.map((m) => m.name)).toEqual(["Post", "SiteSettings", "Membership"])
  })

  it("keeps a field of every widget the engine emits", () => {
    const widgets = new Set(modelNamed(doc, "Post").fields.map((f) => f.widget))
    expect([...widgets].sort()).toEqual([...COVERED_WIDGETS].sort())
  })

  it("carries a model's table, labels, key, list, search and sort", () => {
    const { fields: _fields, ...post } = modelNamed(doc, "Post")
    expect(post).toEqual({
      name: "Post",
      tableName: "posts",
      label: "Post",
      labelPlural: "Posts",
      primaryKey: ["id"],
      listColumns: ["title", "email", "views"],
      searchFields: ["title", "email"],
      defaultSort: { field: "created_at", direction: "desc" },
      singleton: false,
      primaryKeyTyped: false,
    })
  })

  it("keeps a composite key whole and flags a singleton", () => {
    expect(modelNamed(doc, "Membership").primaryKey).toEqual(["org_id", "user_id"])
    expect(modelNamed(doc, "SiteSettings").singleton).toBe(true)
  })

  it("says whether the caller types the key: the engine sends it only when they do", () => {
    expect(modelNamed(doc, "SiteSettings").primaryKeyTyped).toBe(true)
    expect(modelNamed(doc, "Post").primaryKeyTyped).toBe(false)
    expect(modelNamed(doc, "Membership").primaryKeyTyped).toBe(false)
  })

  it("gives a model the project set no label for the words Studio shows, never null", () => {
    expect(modelNamed(doc, "SiteSettings")).toMatchObject({ label: "Site Setting", labelPlural: "Site Settings" })
  })

  it("keeps the words the project set", () => {
    const raw = { ...POST, name: "BlogPost", label: "Article", labelPlural: "Articles & more" }
    const [model] = modelDetailsDocument({ version: 1, models: [raw] }).models
    expect(model).toMatchObject({ label: "Article", labelPlural: "Articles & more" })
  })

  it("treats an empty label as unset", () => {
    const [model] = modelDetailsDocument({ version: 1, models: [{ ...POST, name: "BlogPost", label: "", labelPlural: "" }] }).models
    expect(model).toMatchObject({ label: "Blog Post", labelPlural: "Blog Posts" })
  })

  it.each(DERIVED_LABELS)("%s is %s and %s, the words Studio derives from the same helper", (name, label, labelPlural) => {
    const [model] = modelDetailsDocument({ version: 1, models: [{ ...POST, name, label: null, labelPlural: null }] }).models
    expect(model).toMatchObject({ label, labelPlural })
    expect({ label, labelPlural }).toEqual(modelLabels(name))
  })

  it("carries a field's label, input, flags, list hints, options and validation", () => {
    expect(fieldNamed(doc, "Post", "title")).toEqual({
      name: "title",
      label: "Title",
      widget: "text",
      required: true,
      readOnly: false,
      localized: false,
      showInList: true,
      filterable: true,
      sortable: true,
      validation: { maxLength: 120, minLength: 2 },
    })
    expect(fieldNamed(doc, "Post", "tags").options).toEqual({
      target: "tags",
      cardinality: "manyToMany",
      junctionTable: "posts_tags",
      localKey: "post_id",
      foreignKey: "tag_id",
    })
    expect(fieldNamed(doc, "Post", "price").validation).toEqual({ min: "0", max: "99999.99" })
    expect(fieldNamed(doc, "Post", "comments").readOnly).toBe(true)
    expect(fieldNamed(doc, "Post", "body").localized).toBe(true)
  })

  it("carries the link columns of a relation to a composite-key model", () => {
    expect(fieldNamed(doc, "Post", "membership").options).toEqual({
      target: "memberships",
      cardinality: "belongsTo",
      keyColumns: [
        { column: "org", references: "org", shared: true },
        { column: "membership_seat", references: "seat", shared: false },
      ],
    })
    expect(fieldNamed(doc, "Post", "badges").options).toEqual({
      target: "badges",
      cardinality: "manyToMany",
      junctionTable: "badge_post",
      localKeys: ["post_id"],
      foreignKeys: ["badge_org", "badge_seat"],
    })
  })

  it("carries the block types of a blocks field with their own fields", () => {
    const options = fieldNamed(doc, "Post", "sections").options
    expect(options?.blockTypes).toEqual([
      {
        name: "hero",
        label: "Hero",
        fields: [
          expect.objectContaining({ name: "headline", widget: "text", required: true }),
          expect.objectContaining({ name: "mood", widget: "select", options: { values: ["calm", "loud"] } }),
          expect.objectContaining({ name: "image", widget: "image", options: { bucket: "covers" } }),
        ],
      },
    ])
  })
})

/** Every key anywhere in a value, with where it sits, so a stray one names its own level. */
function keysByLevel(doc: ModelDetailsDocument): Record<string, Set<string>> {
  const levels: Record<string, Set<string>> = {
    model: new Set(), field: new Set(), option: new Set(), validation: new Set(), block: new Set(), sort: new Set(),
  }
  const addField = (f: ModelDetailsDocument["models"][number]["fields"][number]): void => {
    for (const k of Object.keys(f)) levels["field"]?.add(k)
    for (const k of Object.keys(f.options ?? {})) levels["option"]?.add(k)
    for (const k of Object.keys(f.validation ?? {})) levels["validation"]?.add(k)
    for (const block of f.options?.blockTypes ?? []) {
      for (const k of Object.keys(block)) levels["block"]?.add(k)
      block.fields.forEach(addField)
    }
  }
  for (const m of doc.models) {
    for (const k of Object.keys(m)) levels["model"]?.add(k)
    for (const k of Object.keys(m.defaultSort ?? {})) levels["sort"]?.add(k)
    m.fields.forEach(addField)
  }
  return levels
}

describe("what is left out", () => {
  it("names no key outside the allow-list at any level, even with unknown keys on every input object", () => {
    const levels = keysByLevel(modelDetailsDocument(withExtraKeys(ENGINE_ADMIN_DOCUMENT)))
    const allowed: Record<string, string[]> = {
      model: MODEL_KEYS, field: FIELD_KEYS, option: OPTION_KEYS, validation: VALIDATION_KEYS, block: BLOCK_KEYS, sort: SORT_KEYS,
    }
    for (const [level, keys] of Object.entries(levels)) {
      expect([...keys].filter((k) => !(allowed[level] ?? []).includes(k)), level).toEqual([])
    }
  })

  it("gives the same document with or without the unknown keys", () => {
    expect(modelDetailsDocument(withExtraKeys(ENGINE_ADMIN_DOCUMENT))).toEqual(modelDetailsDocument(ENGINE_ADMIN_DOCUMENT))
  })

  it("puts none of the private values in the generated file", () => {
    for (const input of [ENGINE_ADMIN_DOCUMENT, withExtraKeys(ENGINE_ADMIN_DOCUMENT)]) {
      const text = generateProjectModels(input)
      for (const secret of [...PRIVATE_VALUES, "leaked-extra-value", "leakedByAccident"]) {
        expect(text.includes(secret), secret).toBe(false)
      }
    }
  })

  it("leaves out the top-level settings and a model's hooks, indexes, constraints and versions by name", () => {
    const text = generateProjectModels(ENGINE_ADMIN_DOCUMENT)
    for (const key of [
      "adminRoles", "navigation", "projectName", "storageBuckets", "publishing", "globals", "studioKeeps", "hasHooks",
      "indexes", "constraints", "versions", "softDelete", "timestamps", "localization", "defaultLocale",
    ]) {
      expect(text.includes(`"${key}"`), key).toBe(false)
    }
  })
})

describe("untrusted input", () => {
  const empty: ModelDetailsDocument = { version: 1, models: [] }
  const model = ENGINE_MODELS

  it.each([
    ["null", null],
    ["a string", "models"],
    ["a number", 7],
    ["an array", [1, 2]],
    ["no version", { models: model }],
    ["a later version", { version: 2, models: model }],
    ["models that are not a list", { version: 1, models: "x" }],
  ])("gives an empty document for %s", (_name, input) => {
    expect(modelDetailsDocument(input)).toEqual(empty)
    expect(() => generateProjectModels(input)).not.toThrow()
  })

  it("skips a model that is not an object or lacks its name, table, label keys or key", () => {
    const good = { ...POST }
    const without = (key: string): unknown => Object.fromEntries(Object.entries(good).filter(([k]) => k !== key))
    const input = {
      version: 1,
      models: [null, "x", 3, [], good, without("name"), without("tableName"), without("label"), without("labelPlural"), without("primaryKey"), { ...good, primaryKey: [] }, { ...good, primaryKey: [1] }],
    }
    expect(modelDetailsDocument(input).models.map((m) => m.name)).toEqual(["Post"])
  })

  it("skips a field that is not an object or lacks its name, label or input type, and keeps the rest", () => {
    const post = { ...POST, fields: [null, 1, "x", [], { label: "No name", widget: "text" }, { name: "a", widget: "text" }, { name: "b", label: "B" }, { name: "c", label: "C", widget: 4 }, { name: "ok", label: "Ok", widget: "text" }] }
    const names = modelDetailsDocument({ version: 1, models: [post] }).models[0]?.fields.map((f) => f.name)
    expect(names).toEqual(["ok"])
  })

  it("skips a model whose fields are not a list, and keeps one with no usable field, with none", () => {
    const post = POST
    expect(modelDetailsDocument({ version: 1, models: [{ ...post, fields: "x" }] }).models).toEqual([])
    expect(modelDetailsDocument({ version: 1, models: [{ ...post, fields: [null] }] }).models[0]?.fields).toEqual([])
  })

  it("carries a field the engine marks immutable, and no key for one that is not", () => {
    const fields = [
      { name: "a", label: "A", widget: "text", immutable: true },
      { name: "b", label: "B", widget: "text", immutable: 1 },
    ]
    const out = modelDetailsDocument({ version: 1, models: [{ ...POST, fields }] }).models[0]
    expect(out?.fields[0]).toMatchObject({ name: "a", immutable: true })
    expect(out?.fields[1]).not.toHaveProperty("immutable")
  })

  it("drops a list, flag, sort, option or bound of the wrong type and keeps the field", () => {
    const wrong = {
      name: "f", label: "F", widget: "select", required: "yes", readOnly: 1, localized: null, showInList: "no",
      options: { values: ["a", 2], target: 5, bucket: "ok", cardinality: {}, blockTypes: "x", step: ["1"] },
      validation: { maxLength: "12", minLength: 2, min: { n: 1 }, max: "10" },
    }
    const post = { ...POST, listColumns: "x", searchFields: [1, "a"], defaultSort: { field: "x", direction: "sideways" }, singleton: "yes", primaryKeyTyped: "yes", fields: [wrong] }
    const out = modelDetailsDocument({ version: 1, models: [post] }).models[0]
    expect(out).toMatchObject({ listColumns: [], searchFields: [], defaultSort: null, singleton: false, primaryKeyTyped: false })
    expect(out?.fields).toEqual([
      {
        name: "f", label: "F", widget: "select", required: false, readOnly: false, localized: false, showInList: false,
        filterable: false, sortable: false, options: { bucket: "ok" }, validation: { minLength: 2, max: "10" },
      },
    ])
  })

  it("drops options and validation that are not objects, and block types and fields that are not usable", () => {
    const fields = [
      { name: "a", label: "A", widget: "text", options: "x", validation: [1] },
      { name: "b", label: "B", widget: "blocks", options: { blockTypes: [null, { name: "n" }, { name: "n", label: "N", fields: "x" }, { name: "ok", label: "Ok", fields: [null, { name: "x", label: "X", widget: "text" }] }] } },
    ]
    const post = { ...POST, fields }
    const out = modelDetailsDocument({ version: 1, models: [post] }).models[0]
    expect(out?.fields[0]).not.toHaveProperty("options")
    expect(out?.fields[0]).not.toHaveProperty("validation")
    expect(out?.fields[1]?.options?.blockTypes).toEqual([
      { name: "ok", label: "Ok", fields: [expect.objectContaining({ name: "x" })] },
    ])
  })
})

/** The same document with every object map's keys written in the reverse order. */
function reverseKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reverseKeys)
  if (value === null || typeof value !== "object") return value
  return Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reverseKeys(v)]))
}

describe("generateProjectModels", () => {
  it("writes a header, then the document as plain data with no imports", () => {
    const text = generateProjectModels(ENGINE_ADMIN_DOCUMENT)
    expect(text.startsWith("// Generated by supatype CLI, do not edit manually.")).toBe(true)
    expect(text).toContain("export const models = {")
    expect(text).toMatch(/\} as const\n$/)
    expect(text).not.toMatch(/^import /m)
  })

  it("gives the same bytes twice", () => {
    expect(generateProjectModels(ENGINE_ADMIN_DOCUMENT)).toBe(generateProjectModels(ENGINE_ADMIN_DOCUMENT))
  })

  it("does not depend on the order of keys in the input", () => {
    expect(generateProjectModels(reverseKeys(ENGINE_ADMIN_DOCUMENT))).toBe(generateProjectModels(ENGINE_ADMIN_DOCUMENT))
  })

  it("holds exactly the document the cut gives", () => {
    const text = generateProjectModels(ENGINE_ADMIN_DOCUMENT)
    const body = /export const models = (\{[\s\S]*\}) as const\n$/.exec(text)?.[1]
    expect(JSON.parse(body ?? "null")).toEqual(modelDetailsDocument(ENGINE_ADMIN_DOCUMENT))
  })

  it("compiles as a module, and its data fits the document type", () => {
    expect(compile(generateProjectModels(ENGINE_ADMIN_DOCUMENT), "const check: ModelDetailsDocument = models\nvoid check")).toEqual([])
  })

  it("is refused by the compiler when the data is not that type", () => {
    const text = generateProjectModels(ENGINE_ADMIN_DOCUMENT).replace('"version": 1', '"version": 2')
    expect(compile(text, "const check: ModelDetailsDocument = models\nvoid check")).not.toEqual([])
  })
})

const MODEL_DETAILS_SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), "../../common/src/model-details.ts")

/** Compile `text` as a module, followed by `consumer`, which sees the document type; returns diagnostics. */
function compile(text: string, consumer: string): string[] {
  const dir = mkdtempSync(join(tmpdir(), "supatype-models-"))
  try {
    const file = join(dir, "models.ts")
    const importLine = `import type { ModelDetailsDocument } from ${JSON.stringify(MODEL_DETAILS_SOURCE.replace(/\\/g, "/"))}\n`
    writeFileSync(file, `${importLine}${text}\n${consumer}\n`)
    const program = ts.createProgram([file], {
      strict: true,
      exactOptionalPropertyTypes: true,
      noEmit: true,
      skipLibCheck: true,
      isolatedModules: true,
      target: ts.ScriptTarget.ES2022,
      lib: ["lib.es2022.d.ts"],
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      allowImportingTsExtensions: true,
    })
    return ts
      .getPreEmitDiagnostics(program)
      .filter((d) => d.file !== undefined && resolve(d.file.fileName) === resolve(file))
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe("written beside the client", () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  /** The engine's document as the commands hold it, made the one way they make it. */
  function engineDocument(): EngineAdminDocument {
    const document = finishAdminDocument(structuredClone(ENGINE_ADMIN_DOCUMENT), { models: [] })
    if (document === undefined) throw new Error("the fixture is not a document")
    return document
  }

  function project(): string {
    const dir = mkdtempSync(join(tmpdir(), "supatype-models-project-"))
    dirs.push(dir)
    return dir
  }

  it("writes models.ts next to client.ts when the caller has the admin document", () => {
    const cwd = project()
    const messages = writeAstDerivedOutputs({ cwd, ast: { models: [] }, admin: engineDocument(), ...projectOutputPaths(undefined) })
    const file = join(cwd, "supatype", "generated", "models.ts")
    expect(existsSync(join(cwd, "supatype", "generated", "client.ts"))).toBe(true)
    expect(readFileSync(file, "utf8")).toBe(generateProjectModels(ENGINE_ADMIN_DOCUMENT))
    expect(messages).toContain("Model details written to supatype/generated/models.ts")
  })

  it("writes each model's children from the project's AST", () => {
    const cwd = project()
    const ast = { models: [{ name: "Post", fields: {}, options: {}, annotations: { platform: { children: { comments: { ops: ["create"], max: 3 } } } } }] }
    writeAstDerivedOutputs({ cwd, ast, admin: engineDocument(), ...projectOutputPaths(undefined) })
    const written = readFileSync(join(cwd, "supatype", "generated", "models.ts"), "utf8")
    expect(written).toBe(generateProjectModels(ENGINE_ADMIN_DOCUMENT, ast))
    expect(written).toContain('"field": "comments"')
  })

  it("follows a moved client path, as client.ts does", () => {
    const cwd = project()
    writeAstDerivedOutputs({ cwd, ast: { models: [] }, admin: engineDocument(), clientPath: "src/db/client.d.ts" })
    expect(existsSync(join(cwd, "src", "db", "models.ts"))).toBe(true)
  })

  it("writes nothing when there is no admin document, rather than a file describing no models", () => {
    const cwd = project()
    writeAstDerivedOutputs({ cwd, ast: { models: [] }, ...projectOutputPaths(undefined) })
    expect(existsSync(join(cwd, "supatype", "generated", "models.ts"))).toBe(false)
  })
})
