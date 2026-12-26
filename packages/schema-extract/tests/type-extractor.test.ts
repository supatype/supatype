import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import type { ModelAstV2 } from "../src/schema-ast-v2.js"
import { isArrayOf, isJsonObject, isShape, isString, optional } from "@supatype/shared"
import { generateClientAugmentation } from "../src/augmentation-generator.js"
import { extractSchemaAstFromTypes } from "../src/type-extractor.js"
import { expectShape } from "./support/json.js"

const dirs: string[] = []

function tableName(model: ModelAstV2 | undefined): string | undefined {
  return model?.annotations.db.tableName
}

function modelAccess(model: ModelAstV2 | undefined): Record<string, unknown> {
  return model?.annotations.platform.access ?? {}
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe("extractSchemaAstFromTypes", () => {
  it("extracts exported Model aliases into engine-compatible AST", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Slug, Unique, RichText, Optional, Public, Owner, RelatedTo } from "@supatype/types"

export type Post = Model<{
  id: UUID
  slug: Unique<Slug>
  title: string
  body: RichText
  publishedAt: Optional<Date>
}, {
  access: { read: Public; update: Owner<"author_id">; delete: Owner<"author_id"> }
}>

export type Comment = Model<{
  id: UUID
  post: RelatedTo<Post>
}, {
  access: { read: Public }
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    expect(ast).not.toBeNull()
    expect(ast?.astVersion).toBe(2)
    expect(ast?.models).toHaveLength(2)
    const post = ast?.models.find((m) => m.name === "Post")
    const comment = ast?.models.find((m) => m.name === "Comment")
    expect(tableName(post)).toBe("post")
    expect(comment?.fields["post"]).toMatchObject({
      kind: "relation",
      cardinality: "belongsTo",
      target: "Post",
      annotations: { db: { foreignKey: "post_id" } },
    })
    expect(post?.fields["id"]).toMatchObject({
      kind: "uuid",
      annotations: { db: { pgType: "UUID", unique: true } },
      primaryKey: true,
      required: true,
      default: { kind: "genRandomUuid" },
    })
    expect(post?.fields["slug"]).toMatchObject({
      kind: "slug",
      from: "title",
      annotations: { db: { unique: true } },
    })
    expect(modelAccess(post)["read"]).toEqual({ type: "public" })
    expect(modelAccess(post)["update"]).toEqual({ type: "owner", field: "author_id" })
    expect(modelAccess(post)["delete"]).toEqual({ type: "owner", field: "author_id" })
  })

  it("emits DEFAULT now for created_at / updated_at timestamp columns", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-audit-ts-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Timestamp } from "@supatype/types"

export type Entry = Model<{ id: UUID; created_at: Timestamp; updated_at: Timestamp }>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const entry = ast?.models.find((m) => m.name === "Entry")
    expect(entry?.fields["created_at"]).toMatchObject({
      kind: "datetime",
      annotations: { db: { serverGenerated: true, pgType: "TIMESTAMP WITH TIME ZONE" } },
      default: { kind: "now" },
    })
    expect(entry?.fields["updated_at"]).toMatchObject({
      kind: "datetime",
      annotations: { db: { serverGenerated: true, pgType: "TIMESTAMP WITH TIME ZONE" } },
      default: { kind: "now" },
    })
  })

  it("extracts Owner<Model, Key> using the key argument", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-owner-model-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Public, Owner } from "@supatype/types"

export type User = Model<{
  id: UUID
}, {
  access: { read: Public; update: Owner<User, "id">; delete: Owner<User, "id"> }
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const user = ast?.models.find((m) => m.name === "User")
    expect(modelAccess(user)["update"]).toEqual({ type: "owner", field: "id" })
    expect(modelAccess(user)["delete"]).toEqual({ type: "owner", field: "id" })
  })

  it("emits Owner on a UUID column as written, in row and field rules (A7-N3)", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-owner-column-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Owner, LoggedIn } from "@supatype/types"

export type Note = Model<{
  id: UUID
  owner_id: UUID
  body: string
  secret: string
}, {
  access: {
    read: Owner<"owner_id">
    create: LoggedIn
    update: Owner<"owner_id">
    delete: Owner<"owner_id">
    fields: { secret: { read: Owner<"owner_id">; write: Owner<"owner_id"> } }
  }
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const note = ast?.models.find((m) => m.name === "Note")
    const owner = { type: "owner", field: "owner_id" }
    expect(modelAccess(note)["read"]).toEqual(owner)
    expect(modelAccess(note)["update"]).toEqual(owner)
    expect(modelAccess(note)["delete"]).toEqual(owner)
    expect(modelAccess(note)["fields"]).toEqual({ secret: { read: owner, write: owner } })
    expect(note?.fields["owner_id"]).toMatchObject({ kind: "uuid" })
  })

  it("maps SupatypeAuthUser relations and OwnerFrom relation keys", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-auth-owner-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, RelatedTo, SupatypeAuthUser, OwnerFrom, LoggedIn } from "@supatype/types"

export type Post = Model<{
  id: UUID
  authUser: RelatedTo<SupatypeAuthUser>
}, {
  access: { create: LoggedIn; update: OwnerFrom<"authUser">; delete: OwnerFrom<"authUser"> }
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const post = ast?.models.find((m) => m.name === "Post")
    expect(post?.fields["authUser"]).toMatchObject({
      kind: "relation",
      cardinality: "belongsTo",
      target: "supatype:user",
      annotations: { db: { foreignKey: "auth_user_id" } },
    })
    expect(modelAccess(post)["update"]).toEqual({ type: "owner", field: "authUser" })
    expect(modelAccess(post)["delete"]).toEqual({ type: "owner", field: "authUser" })
  })

  it("unwraps Default<> so boolean fields stay boolean in the AST", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Default } from "@supatype/types"

export type Flags = Model<{
  id: UUID
  isActive: Default<boolean, true>
}>
`,
      "utf8",
    )
    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    expect(ast?.models[0]?.fields["isActive"]).toMatchObject({
      kind: "boolean",
      annotations: { db: { pgType: "BOOLEAN" } },
      default: { kind: "value", value: true },
    })
  })

  it("extracts Default<> literal values for scalars and RichText plain-string defaults", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-defaults-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Default, Int, RichText } from "@supatype/types"

export type Product = Model<{
  id: UUID
  stock: Default<Int, 0>
  blurb: Default<RichText, "Welcome to our site.">
}>
`,
      "utf8",
    )
    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    expect(ast?.models[0]?.fields["stock"]).toMatchObject({
      kind: "integer",
      default: { kind: "value", value: 0 },
    })
    expect(ast?.models[0]?.fields["blurb"]).toMatchObject({
      kind: "richText",
      annotations: { db: { pgType: "JSONB" }, platform: { editor: "rich" } },
      default: { kind: "value", value: "Welcome to our site." },
    })
  })

  it("extracts RichText<\"…\"> inline default (equivalent to Default<RichText, \"…\">)", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-richtext-inline-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, RichText } from "@supatype/types"

export type Page = Model<{
  id: UUID
  intro: RichText<"Welcome to Elmside.">
}>
`,
      "utf8",
    )
    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    expect(ast?.models[0]?.fields["intro"]).toMatchObject({
      kind: "richText",
      annotations: { db: { pgType: "JSONB" }, platform: { editor: "rich" } },
      default: { kind: "value", value: "Welcome to Elmside." },
    })
  })

  it("errors when RichText inline default and Default<> are both set", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-richtext-double-default-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Default, RichText } from "@supatype/types"

export type Page = Model<{
  id: UUID
  intro: Default<RichText<"a">, "b">
}>
`,
      "utf8",
    )
    expect(() => extractSchemaAstFromTypes(schemaPath, dir)).toThrow(
      /either Default<…> or an inline type default/,
    )
  })

  it("extracts Bucket<> config into storageBuckets and field accessMode", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-bucket-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Public, LoggedIn, ImageAsset, Bucket } from "@supatype/types"

export type covers = Bucket<
  "covers",
  {
    accessMode: "public"
    maxSize: "2MB"
    accept: readonly ["image/jpeg", "image/png"]
    access: { read: Public; create: LoggedIn; delete: LoggedIn }
  }
>

export type Post = Model<{
  id: UUID
  hero: ImageAsset<covers>
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    expect(ast?.storageBuckets).toBeDefined()
    const b = ast?.storageBuckets?.find((x) => x.id === "covers")
    expect(b?.public).toBe(true)
    expect(b?.accessMode).toBe("public")
    expect(b?.fileSizeLimit).toBe(2 * 1024 * 1024)
    expect(b?.allowedMimeTypes).toEqual(["image/jpeg", "image/png"])
    expect(b?.access?.read).toEqual({ type: "public" })

    const hero = ast?.models[0]?.fields["hero"]
    expect(hero).toMatchObject({ kind: "image", bucket: "covers", accessMode: "public" })
  })

  // A push rewrites a bucket's visibility only when the schema names it, so a bucket made public at
  // runtime stays public. The extractor sent `accessMode: "private"` and `public: false` for every
  // bucket that named no mode, which named it private and undid the runtime change on every push.
  it("leaves a bucket's visibility out when the schema names none", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-bucket-undeclared-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, ImageAsset, Bucket } from "@supatype/types"

export type uploads = Bucket<"uploads", { maxSize: "1MB" }>

export type Post = Model<{
  id: UUID
  photo: ImageAsset<uploads>
}>
`,
      "utf8",
    )
    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const b = ast?.storageBuckets?.find((x) => x.id === "uploads")
    expect(b).toEqual({ id: "uploads", fileSizeLimit: 1024 * 1024 })
    // The field still reads as private, as the storage service treats a bucket with no mode.
    expect(ast?.models[0]?.fields["photo"]).toMatchObject({ bucket: "uploads", accessMode: "private" })
  })

  // A bucket has the same four operations a model has, each its own rule. `update` used to be
  // skipped without a word, so an overwrite rule the author wrote was simply never enforced.
  function bucketWithAccess(access: string): string {
    const dir = mkdtempSync(join(tmpdir(), "supatype-bucket-rules-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Bucket, BucketPublic, BucketLoggedIn, BucketOwner, FileAsset, Eq, All, Folder, AuthUid, Claim, Literal } from "@supatype/types"

export type avatars = Bucket<"avatars", { accessMode: "public"; access: ${access} }>

export type Profile = Model<{
  id: UUID
  avatar: FileAsset<avatars>
}>
`,
      "utf8",
    )
    return schemaPath
  }

  it("extracts all four bucket rules, update included", () => {
    const schemaPath = bucketWithAccess(
      "{ read: BucketPublic; create: BucketLoggedIn; update: BucketOwner; delete: BucketOwner }",
    )
    const ast = extractSchemaAstFromTypes(schemaPath, join(schemaPath, ".."))
    const b = ast?.storageBuckets?.find((x) => x.id === "avatars")
    expect(b?.access).toEqual({
      read: { type: "public" },
      create: { type: "authenticated" },
      update: { type: "owner", field: "owner_id" },
      delete: { type: "owner", field: "owner_id" },
    })
  })

  it("refuses a bucket rule key that is not an operation, rather than dropping it", () => {
    const schemaPath = bucketWithAccess("{ read: BucketPublic; remove: BucketOwner }")
    expect(() => extractSchemaAstFromTypes(schemaPath, join(schemaPath, ".."))).toThrow(
      /Bucket "avatars": `remove` is not a bucket rule\. Use read, create, update or delete\./,
    )
  })

  it("extracts a per-user folder rule as the first folder equal to the caller", () => {
    const schemaPath = bucketWithAccess(
      "{ create: Eq<Folder<1>, AuthUid>; update: Eq<Folder<1>, AuthUid> }",
    )
    const ast = extractSchemaAstFromTypes(schemaPath, join(schemaPath, ".."))
    const rule = {
      type: "compare",
      op: "eq",
      left: { kind: "folder", index: 1 },
      right: { kind: "authUid" },
    }
    expect(ast?.storageBuckets?.find((x) => x.id === "avatars")?.access).toEqual({
      create: rule,
      update: rule,
    })
  })

  it("extracts a registered-only rule from a claim", () => {
    const schemaPath = bucketWithAccess(
      '{ create: All<[BucketLoggedIn, Eq<Claim<"is_anonymous">, Literal<false>>]> }',
    )
    const ast = extractSchemaAstFromTypes(schemaPath, join(schemaPath, ".."))
    expect(ast?.storageBuckets?.find((x) => x.id === "avatars")?.access).toEqual({
      create: {
        type: "all",
        rules: [
          { type: "authenticated" },
          {
            type: "compare",
            op: "eq",
            left: { kind: "claim", path: "is_anonymous" },
            right: { kind: "literal", value: false },
          },
        ],
      },
    })
  })

  it.each(["0", "-1", "1.5", '"1"'])("refuses Folder<%s>, which is not a position from 1", (position) => {
    const schemaPath = bucketWithAccess(`{ create: Eq<Folder<${position}>, AuthUid> }`)
    expect(() => extractSchemaAstFromTypes(schemaPath, join(schemaPath, ".."))).toThrow(
      /`Folder<>` takes the folder's position as a whole number from 1/,
    )
  })

  it("refuses Folder in a model's rule", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-folder-model-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `import type { Model, UUID, Eq, Folder, AuthUid } from "@supatype/types"
export type Note = Model<{ id: UUID }, { access: { read: Eq<Folder<1>, AuthUid> } }>
`,
      "utf8",
    )
    expect(() => extractSchemaAstFromTypes(schemaPath, dir)).toThrow(
      /Model "Note": `Folder<>` is not supported in an `access` rule/,
    )
  })

  it("extracts accessMode custom and s3BucketPolicy string", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-bucket-custom-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, ImageAsset, Bucket } from "@supatype/types"

export type assets = Bucket<"legacy", {
  accessMode: "custom"
  s3BucketPolicy: '{"Version":"2012-10-17"}'
}>

export type X = Model<{
  id: UUID
  f: ImageAsset<assets>
}>
`,
      "utf8",
    )
    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const b = ast?.storageBuckets?.find((x) => x.id === "legacy")
    expect(b?.accessMode).toBe("custom")
    expect(b?.public).toBe(false)
    expect(b?.s3BucketPolicy).toBe('{"Version":"2012-10-17"}')
  })

  // The engine writes the bucket's row itself on a push, so the storage service's own check that
  // the policy is a JSON object never saw it: the service answered 409 and the bad policy stayed.
  it("refuses an s3BucketPolicy that is not a JSON object, naming the bucket", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-bucket-policy-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    const schema = (policy: string): string =>
      [
        `import type { Model, UUID, ImageAsset, Bucket } from "@supatype/types"`,
        `export type assets = Bucket<"legacy", { accessMode: "custom"; s3BucketPolicy: '${policy}' }>`,
        "export type X = Model<{ id: UUID; f: ImageAsset<assets> }>",
      ].join("\n")
    for (const policy of ['{"Version":', '[1, 2]', '"text"']) {
      writeFileSync(schemaPath, schema(policy), "utf8")
      expect(() => extractSchemaAstFromTypes(schemaPath, dir)).toThrow(
        /Bucket "legacy": s3BucketPolicy is not a JSON object\. Write the policy as a JSON object in a string/,
      )
    }
  })

  it("extracts slug source field from Slug<\"name\">", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Slug, Unique } from "@supatype/types"

export type Article = Model<{
  id: UUID
  name: string
  slug: Unique<Slug<"name">>
}>
`,
      "utf8",
    )
    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    expect(ast?.models[0]?.fields["slug"]).toMatchObject({ kind: "slug", from: "name" })
  })

  it("normalizes RelatedTo foreign keys for fields ending in Id/ID", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, RelatedTo } from "@supatype/types"

export type Author = Model<{ id: UUID }>

export type Comment = Model<{
  id: UUID
  author: RelatedTo<Author>
  userId: RelatedTo<Author>
  customerID: RelatedTo<Author>
}>
`,
      "utf8",
    )
    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const comment = ast?.models.find((m) => m.name === "Comment")
    expect(comment?.fields["author"]).toMatchObject({
      annotations: { db: { foreignKey: "author_id" } },
    })
    expect(comment?.fields["userId"]).toMatchObject({
      annotations: { db: { foreignKey: "user_id" } },
    })
    expect(comment?.fields["customerID"]).toMatchObject({
      annotations: { db: { foreignKey: "customer_id" } },
    })
  })

  it("extracts EditorReadOnly wrapper as readOnly field metadata", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-readonly-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, EditorReadOnly, RelatedTo } from "@supatype/types"

export type User = Model<{ id: UUID }>

export type Doc = Model<{
  id: UUID
  title: EditorReadOnly<string>
  owner: EditorReadOnly<RelatedTo<User>>
}>
`,
      "utf8",
    )
    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const doc = ast?.models.find((m) => m.name === "Doc")
    expect(doc?.fields["title"]).toMatchObject({
      kind: "text",
      annotations: { platform: { readOnly: true } },
    })
    expect(doc?.fields["owner"]).toMatchObject({
      kind: "relation",
      annotations: { platform: { readOnly: true } },
    })
  })

  it("extracts Computed wrapper as readOnly + serverGenerated metadata", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-computed-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Computed, Optional } from "@supatype/types"

export type Doc = Model<{
  id: UUID
  summary: Computed<Optional<string>>
}>
`,
      "utf8",
    )
    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const doc = ast?.models.find((m) => m.name === "Doc")
    expect(doc?.fields["summary"]).toMatchObject({
      kind: "text",
      required: false,
      annotations: { db: { serverGenerated: true }, platform: { readOnly: true } },
    })
  })

  it("extracts ComputedFrom sources on text (single + tuple)", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-computed-from-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, ComputedFrom, Optional } from "@supatype/types"

export type Article = Model<{
  id: UUID
  title: string
  subtitle: string
  excerpt: Optional<ComputedFrom<string, "title">>
  teaser: Optional<ComputedFrom<string, readonly ["title", "subtitle"]>>
}>
`,
      "utf8",
    )
    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const article = ast?.models.find((m) => m.name === "Article")
    expect(article?.fields["excerpt"]).toMatchObject({
      kind: "text",
      required: false,
      sources: ["title"],
    })
    expect(article?.fields["teaser"]).toMatchObject({
      kind: "text",
      required: false,
      sources: ["title", "subtitle"],
    })
  })

  it("extracts ComputedFrom template string and inferred sources", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-computed-tpl-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, ComputedFrom, Optional } from "@supatype/types"

export type Note = Model<{
  id: UUID
  title: string
  author: string
  published_at: string
  description: string
  summary: Optional<ComputedFrom<string, "Author: {author} | Date: {published_at}\\n{truncate(description, 100)}">>
}>
`,
      "utf8",
    )
    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const note = ast?.models.find((m) => m.name === "Note")
    const isComputed = isShape({ sources: optional(isArrayOf(isString)), template: optional(isString) })
    const summary = expectShape(note?.fields["summary"], isComputed)
    expect(summary).toMatchObject({
      kind: "text",
      required: false,
      template: "Author: {author} | Date: {published_at}\n{truncate(description, 100)}",
    })
    expect(new Set(summary.sources ?? [])).toEqual(new Set(["author", "published_at", "description"]))
  })

  it("extracts singleton: true with default _global_ table name", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-singleton-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Public, Role, Timestamp } from "@supatype/types"

export type SiteSettings = Model<{
  id: UUID
  site_name: string
  created_at: Timestamp
  updated_at: Timestamp
}, {
  singleton: true
  access: { read: Public; update: Role<"supatype_admin"> }
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const settings = ast?.models.find((m) => m.name === "SiteSettings")
    expect(tableName(settings)).toBe("_global_site_settings")
    expect(settings?.options).toMatchObject({ singleton: true, timestamps: true })
  })

  it("respects tableName override on singleton models", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-singleton-table-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Public } from "@supatype/types"

export type Config = Model<{
  id: UUID
}, {
  singleton: true
  tableName: "config"
  access: { read: Public }
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const config = ast?.models.find((m) => m.name === "Config")
    expect(tableName(config)).toBe("config")
    expect(config?.options.singleton).toBe(true)
  })

  it("carries a model's label overrides to the engine as options", () => {
    // Presentation only: the engine passes these to Studio, which otherwise inflects the type
    // name and cannot know that "Places of Interest" has its noun first.
    const dir = mkdtempSync(join(tmpdir(), "supatype-model-labels-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Public } from "@supatype/types"

export type PlacesOfInterest = Model<{
  id: UUID
}, {
  label: "Place of Interest"
  labelPlural: "Places of Interest"
  access: { read: Public }
}>

export type Post = Model<{
  id: UUID
}, {
  access: { read: Public }
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const places = ast?.models.find((m) => m.name === "PlacesOfInterest")
    expect(places?.options).toMatchObject({ label: "Place of Interest", labelPlural: "Places of Interest" })
    const post = ast?.models.find((m) => m.name === "Post")
    expect(post?.options).not.toHaveProperty("label")
    expect(post?.options).not.toHaveProperty("labelPlural")
  })

  it("infers timestamps from WithTimestamps wrapper", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-timestamps-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, WithTimestamps, Public } from "@supatype/types"

export type Post = Model<WithTimestamps<{
  id: UUID
  title: string
}>, {
  access: { read: Public }
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const post = ast?.models.find((m) => m.name === "Post")
    expect(post?.options.timestamps).toBe(true)
    expect(post?.options.singleton).toBeUndefined()
  })

  // 0.9.2: `WithPublishable<T>` is `T & Publishable` in `@supatype/types`, but the wrapper was
  // unwrapped to `T` alone, so the `published_at` it adds never reached the table, while the
  // intersection spelling of the same type did add it.
  it("gives WithPublishable the same published_at column as the & Publishable spelling", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-publishable-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, Publishable, Timestamp, UUID, WithPublishable } from "@supatype/types"

export type Wrapped = Model<WithPublishable<{ id: UUID; title: string }>, { tableName: "wrapped" }>
export type Joined = Model<{ id: UUID; title: string } & Publishable, { tableName: "joined" }>
export type Own = Model<WithPublishable<{ id: UUID; published_at: Timestamp }>, { tableName: "own" }>
`,
      "utf8",
    )

    const models = extractSchemaAstFromTypes(schemaPath, dir)?.models ?? []
    const fieldsOf = (name: string) => models.find((m) => m.name === name)?.fields
    expect(Object.keys(fieldsOf("Wrapped") ?? {})).toEqual(["id", "title", "published_at"])
    expect(fieldsOf("Wrapped")).toEqual(fieldsOf("Joined"))
    expect(fieldsOf("Wrapped")?.["published_at"]?.["required"]).not.toBe(true)
    // A model that declares the column itself keeps its own declaration, here a required one.
    expect(Object.keys(fieldsOf("Own") ?? {})).toEqual(["id", "published_at"])
    expect(fieldsOf("Own")?.["published_at"]?.["required"]).toBe(true)
  })

  it("extracts models that use intersection `} & Timestamps` with relational fields", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-intersection-timestamps-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type {
  Model, LoggedIn, Owner, Public, RelatedTo, Unique, Optional, MaxLength, Timestamps, UUID,
} from "@supatype/types"

export type Profile = Model<{
  id: UUID
  display_name: string
}, {
  access: { read: LoggedIn; create: Owner<"id">; update: Owner<"id">; delete: Owner<"id"> }
}>

export type Room = Model<{
  id: UUID
  name: Unique<string>
  topic: Optional<string>
  created_by: RelatedTo<Profile, { required: true }>
} & Timestamps, {
  access: { read: Public; create: LoggedIn; update: Owner<"created_by_id">; delete: Owner<"created_by_id"> }
}>

export type Message = Model<{
  id: UUID
  room: RelatedTo<Room, { required: true, onDelete: "cascade" }>
  author: RelatedTo<Profile, { required: true }>
  body: MaxLength<string, 2000>
} & Timestamps, {
  access: { read: Public; create: LoggedIn; update: Owner<"author_id">; delete: Owner<"author_id"> }
  indexes: [{ fields: ["room_id", "created_at"] }]
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    expect(ast).not.toBeNull()
    expect(ast?.models).toHaveLength(3)

    const room = ast?.models.find((m) => m.name === "Room")
    const message = ast?.models.find((m) => m.name === "Message")

    expect(room).toBeDefined()
    expect(tableName(room)).toBe("room")
    expect(room?.options.timestamps).toBe(true)
    expect(room?.fields["created_by"]).toMatchObject({
      kind: "relation",
      cardinality: "belongsTo",
      target: "Profile",
      required: true,
      annotations: { db: { foreignKey: "created_by_id" } },
    })
    expect(room?.fields["created_at"]).toMatchObject({ kind: "datetime" })
    expect(room?.fields["updated_at"]).toMatchObject({ kind: "datetime" })

    expect(message).toBeDefined()
    expect(tableName(message)).toBe("message")
    expect(message?.options.timestamps).toBe(true)
    expect(message?.fields["room"]).toMatchObject({
      kind: "relation",
      cardinality: "belongsTo",
      target: "Room",
      required: true,
      onDelete: "cascade",
      annotations: { db: { foreignKey: "room_id" } },
    })
    expect(message?.fields["author"]).toMatchObject({
      kind: "relation",
      cardinality: "belongsTo",
      target: "Profile",
      required: true,
    })
    expect(message?.fields["body"]).toMatchObject({
      kind: "text",
      check: 'char_length("{name}") <= 2000',
    })
    const messageIndexes = message?.annotations.db.indexes
    expect(messageIndexes).toHaveLength(1)
    expect(messageIndexes?.[0]).toMatchObject({
      using: "btree",
      unique: false,
      fields: ["room_id", "created_at"],
    })
  })

  it("extracts an index's method and a vector index's distance", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-vector-index-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { GeoPoint, Model, Optional, UUID, Vector } from "@supatype/types"

export type Doc = Model<{
  id: UUID
  near: Optional<GeoPoint>
  embedding: Optional<Vector<3>>
  title: Optional<Vector<3>>
}, {
  indexes: [
    { fields: ["near"], using: "gist" },
    { fields: ["embedding"], using: "hnsw" },
    { fields: ["title"], using: "hnsw", distance: "innerProduct" },
  ]
}>
`,
      "utf8",
    )

    const doc = extractSchemaAstFromTypes(schemaPath, dir)?.models.find((m) => m.name === "Doc")
    const indexes = doc?.annotations.db.indexes
    expect(indexes).toEqual([
      { using: "gist", unique: false, fields: ["near"] },
      { using: "hnsw", unique: false, fields: ["embedding"] },
      { using: "hnsw", unique: false, fields: ["title"], distance: "innerProduct" },
    ])
  })

  describe("a model's indexes", () => {
    /** The indexes extracted from a `Member` model whose options are `options`, after `aliases`. */
    function memberIndexes(options: string, aliases = ""): unknown[] | undefined {
      const dir = mkdtempSync(join(tmpdir(), "supatype-index-option-"))
      dirs.push(dir)
      const schemaPath = join(dir, "schema.ts")
      writeFileSync(
        schemaPath,
        `
import type { Model, UUID } from "@supatype/types"
${aliases}
export type Member = Model<{ id: UUID; org: string; email: string }, ${options}>
`,
        "utf8",
      )
      return extractSchemaAstFromTypes(schemaPath, dir)?.models.find((m) => m.name === "Member")?.annotations.db.indexes
    }

    it.each([
      ["where", '{ fields: ["email"]; unique: true; where: "deleted_at is null" }'],
      ["expression", '{ fields: ["email"]; expression: "lower(email)" }'],
      ["uniqe", '{ fields: ["email"]; uniqe: true }'],
      ["where", '{ where: "deleted_at is null"; unique: true }'],
    ])("refuses an option it does not know: %s in %s", (option, index) => {
      expect(() => memberIndexes(`{ indexes: [${index}] }`)).toThrow(
        `Model "Member": \`${option}\` is not an option of an index. The options are name, fields, unique, using, distance.`,
      )
    })

    const named = { using: "btree", unique: true, name: "member_key", fields: ["org", "email"] }

    it.each([
      ["the list", '{ indexes: L }', 'type L = [{ name: "member_key"; fields: ["org", "email"]; unique: true }]'],
      ["one index", '{ indexes: [I] }', 'type I = { name: "member_key"; fields: ["org", "email"]; unique: true }'],
      ["part of an index", '{ indexes: [Key & { fields: ["org", "email"] }] }', 'type Key = { name: "member_key"; unique: true }'],
      ["its fields", '{ indexes: [{ name: "member_key"; fields: F; unique: true }] }', 'type F = ["org", "email"]'],
      ["one field", '{ indexes: [{ name: "member_key"; fields: ["org", E]; unique: true }] }', 'type E = "email"'],
      ["its other options", '{ indexes: [{ name: N; fields: ["org", "email"]; unique: U; using: B }] }', 'type N = "member_key"\ntype U = true\ntype B = "btree"'],
    ])("reads a type alias for %s", (_what, options, aliases) => {
      expect(memberIndexes(options, aliases)).toEqual([named])
    })

    it("reads readonly tuples, and takes an empty list and unique: false", () => {
      expect(memberIndexes('{ indexes: readonly [{ fields: readonly ["email"]; unique: false }] }')).toEqual([
        { using: "btree", unique: false, fields: ["email"] },
      ])
      expect(memberIndexes("{ indexes: [] }")).toEqual([])
    })

    it.each([
      ["a list that is not a tuple", '{ indexes: { fields: ["email"] }[] }', "`indexes` must be a tuple of indexes"],
      ["an index that is not an object", '{ indexes: ["email"] }', 'index 1, `"email"`, must be an object type'],
      ["an alias it cannot find", "{ indexes: [Missing] }", "index 1, `Missing`, must be an object type"],
      ["a field that is not a name", '{ indexes: [{ fields: ["org", string]; unique: true }] }', "index 1: `fields` must be a tuple of field names"],
      ["fields that are not a tuple", '{ indexes: [{ fields: "email"[] }] }', "index 1: `fields` must be a tuple of field names"],
      ["no fields", '{ indexes: [{ fields: ["org"] }, { unique: true }] }', "index 2: `fields` must be a tuple of field names"],
      ["empty fields", "{ indexes: [{ fields: [] }] }", "index 1: `fields` must be a tuple of field names"],
      ["unique that is not a literal", '{ indexes: [{ fields: ["email"]; unique: boolean }] }', "index 1: `unique` must be `true`"],
      ["a name that is not a literal", '{ indexes: [{ fields: ["email"]; name: string }] }', "index 1: `name` must be a string literal"],
    ])("refuses %s", (_what, options, message) => {
      expect(() => memberIndexes(options)).toThrow(`Model "Member": ${message}`)
    })
  })

  it("extracts ManyToMany relations with through table option", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-many-to-many-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, ManyToMany, Public, LoggedIn } from "@supatype/types"

export type Course = Model<{
  id: UUID
  title: string
}, {
  access: { read: Public; create: LoggedIn }
}>

export type Student = Model<{
  id: UUID
  name: string
  courses: ManyToMany<Course, { through: "enrollments" }>
}, {
  access: { read: Public; create: LoggedIn }
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const student = ast?.models.find((m) => m.name === "Student")
    expect(student?.fields["courses"]).toMatchObject({
      kind: "relation",
      cardinality: "manyToMany",
      target: "Course",
      through: "enrollments",
    })
  })

  it("extracts models with `} & SoftDelete` intersection", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-intersection-softdelete-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, SoftDelete, Public, LoggedIn } from "@supatype/types"

export type Post = Model<{
  id: UUID
  title: string
} & SoftDelete, {
  access: { read: Public; create: LoggedIn }
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const post = ast?.models.find((m) => m.name === "Post")
    expect(post).toBeDefined()
    expect(post?.fields["deleted_at"]).toMatchObject({ kind: "datetime", required: false })
    expect(post?.options.softDelete).toBe(true)
  })

  it("extracts LocaleConfig into schema AST locales", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-locale-config-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { LocaleConfig, Model, UUID } from "@supatype/types"

export type localeConfig = LocaleConfig<["en", "de"], "en">

export type Page = Model<{ id: UUID; title: string }>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    expect(ast?.locales).toEqual(["en", "de"])
    expect(ast?.defaultLocale).toBe("en")
  })

  it("marks Localized fields as JSONB with localized:true", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-localized-field-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Localized, Model, Optional, RichText, UUID } from "@supatype/types"

export type Page = Model<{
  id: UUID
  title: Localized<string>
  body: Localized<RichText>
  subtitle: Optional<Localized<string>>
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const page = ast?.models.find((m) => m.name === "Page")
    expect(page?.fields["title"]).toMatchObject({
      kind: "text",
      annotations: { db: { pgType: "JSONB" } },
      localized: true,
      required: true,
    })
    expect(page?.fields["body"]).toMatchObject({
      kind: "richText",
      annotations: { db: { pgType: "JSONB" }, platform: { editor: "rich" } },
      localized: true,
    })
    expect(page?.fields["subtitle"]).toMatchObject({
      kind: "text",
      annotations: { db: { pgType: "JSONB" } },
      localized: true,
      required: false,
    })
  })

  it("extracts LocalizedModel with auto-localized copy fields", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-localized-model-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type {
  LocalizedModel,
  UUID,
  ImageAsset,
  NotLocalized,
  Blocks,
  Block,
  Bucket,
} from "@supatype/types"

export type marketing = Bucket<"marketing", { accessMode: "public" }>
export type RuleBlock = Block<"rule", { text: string }>

export type Homepage = LocalizedModel<{
  id: UUID
  hero_title: string
  map_url: NotLocalized<string>
  og_image: ImageAsset<marketing, { localized: true }>
  hero_slides: Blocks<RuleBlock>
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const homepage = ast?.models.find((m) => m.name === "Homepage")
    expect(homepage?.fields["hero_title"]).toMatchObject({
      kind: "text",
      localized: true,
      annotations: { db: { pgType: "JSONB" } },
    })
    expect(homepage?.fields["map_url"]?.localized).toBeUndefined()
    expect(homepage?.fields["og_image"]).toMatchObject({
      kind: "image",
      localized: true,
    })
    const isBlocks = isShape({ blocks: optional(isArrayOf(isShape({ fields: isJsonObject }))) })
    const slides = expectShape(homepage?.fields["hero_slides"], isBlocks)
    expect(slides.blocks?.[0]?.fields["text"]).toMatchObject({
      kind: "text",
      localized: true,
      pgType: "JSONB",
    })
  })

  it("marks Localized<Blocks<...>> as localized column", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-localized-blocks-col-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Localized, Model, UUID, Blocks, Block } from "@supatype/types"

export type Slide = Block<"slide", { image_path: string }>

export type Page = Model<{
  id: UUID
  slides: Localized<Blocks<Slide>>
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const page = ast?.models.find((m) => m.name === "Page")
    expect(page?.fields["slides"]).toMatchObject({
      kind: "blocks",
      localized: true,
      annotations: { db: { pgType: "JSONB" } },
    })
  })

  it("keeps the element type of an array inside a block, so it is typed by element", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-block-array-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Block, Blocks, Int, Model, UUID } from "@supatype/types"

export type Stats = Block<"stats", { counts: Int[]; flags: boolean[]; tags: string[] }>

export type Report = Model<{
  id: UUID
  sections: Blocks<Stats>
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const isBlocks = isShape({ blocks: optional(isArrayOf(isShape({ fields: isJsonObject }))) })
    const report = ast?.models.find((m) => m.name === "Report")
    const fields = expectShape(report?.fields["sections"], isBlocks).blocks?.[0]?.fields
    // The engine refuses an array with no `elementType` ("missing field `elementType`").
    expect(fields?.["counts"]).toMatchObject({ kind: "array", elementType: "INTEGER" })
    expect(fields?.["flags"]).toMatchObject({ kind: "array", elementType: "BOOLEAN" })
    expect(generateClientAugmentation(ast)).toContain(
      '({ type: "stats"; data: { counts: number[]; flags: boolean[]; tags: string[] } })[]',
    )
  })

  describe("a block's preview hint", () => {
    /** Extracts a schema whose one block has `meta` as its third argument; throws what the extractor throws. */
    function extractBlockWith(meta: string): ReturnType<typeof extractSchemaAstFromTypes> {
      const dir = mkdtempSync(join(tmpdir(), "supatype-block-preview-"))
      dirs.push(dir)
      const schemaPath = join(dir, "schema.ts")
      writeFileSync(
        schemaPath,
        `
import type { Block, Blocks, Model, UUID } from "@supatype/types"

export type Hero = Block<"hero", { heading: string; tagline: string; picture: string }, ${meta}>

export type Page = Model<{
  id: UUID
  body: Blocks<Hero>
}>
`,
        "utf8",
      )
      return extractSchemaAstFromTypes(schemaPath, dir)
    }

    function heroOf(ast: ReturnType<typeof extractSchemaAstFromTypes>): unknown {
      const page = ast?.models.find((m) => m.name === "Page")
      const isBlocks = isShape({ blocks: optional(isArrayOf(isJsonObject)) })
      return expectShape(page?.fields["body"], isBlocks).blocks?.[0]
    }

    it("carries title, subtitle and media next to label and icon", () => {
      const ast = extractBlockWith(`{ label: "Hero"; icon: "star"; preview: { title: "heading"; subtitle: "tagline"; media: "picture" } }`)
      expect(heroOf(ast)).toMatchObject({
        name: "hero",
        label: "Hero",
        icon: "star",
        preview: { title: "heading", subtitle: "tagline", media: "picture" },
      })
    })

    it("carries only the keys that were written, and emits no preview when there is none", () => {
      expect(heroOf(extractBlockWith(`{ preview: { title: "heading" } }`))).toMatchObject({ preview: { title: "heading" } })
      const none = heroOf(extractBlockWith(`{ label: "Hero" }`))
      expect(none).not.toHaveProperty("preview")
    })

    it("refuses a key preview does not take, with the line", () => {
      expect(() => extractBlockWith(`{ preview: { title: "heading"; body: "tagline" } }`)).toThrow(
        /Block "hero" \(.*schema\.ts:\d+\): preview takes title, subtitle and media, not "body"/,
      )
    })

    it("refuses a name that is not a field of the block, listing the fields", () => {
      expect(() => extractBlockWith(`{ preview: { title: "nope" } }`)).toThrow(
        /Block "hero" \(.*schema\.ts:\d+\): preview\.title must name one of the block's fields \(heading, tagline, picture\)/,
      )
    })

    it("refuses a value that is not a string literal", () => {
      expect(() => extractBlockWith(`{ preview: { title: string } }`)).toThrow(/preview\.title must name one of the block's fields/)
    })
  })

  it("gives a uuid key inside a block the random uuid default, as a model's gets", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-block-uuid-key-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Block, Blocks, Model, UUID } from "@supatype/types"

export type Card = Block<"card", { id: UUID; title: string }>

export type Board = Model<{
  id: UUID
  cards: Blocks<Card>
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const isBlocks = isShape({ blocks: optional(isArrayOf(isShape({ fields: isJsonObject }))) })
    const board = ast?.models.find((m) => m.name === "Board")
    const fields = expectShape(board?.fields["cards"], isBlocks).blocks?.[0]?.fields
    expect(fields?.["id"]).toMatchObject({ primaryKey: true, default: { kind: "genRandomUuid" } })
    expect(board?.fields["id"]).toMatchObject({ primaryKey: true, default: { kind: "genRandomUuid" } })
  })

  it("reads the blocks of Blocks<T> through an alias naming their union", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-block-union-alias-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Block, Blocks, MaxItems, Model, UUID } from "@supatype/types"

export type HeroBlock = Block<"hero", { heading: string }>
export type ProseBlock = Block<"prose", { body: string }>
export type PageBlock = HeroBlock | ProseBlock | Block<"divider", { thick: boolean }>

export type Page = Model<{
  id: UUID
  body: MaxItems<Blocks<PageBlock>, 20>
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const isBlocks = isShape({ blocks: isArrayOf(isShape({ name: isString })) })
    const body = expectShape(ast?.models[0]?.fields["body"], isBlocks)
    expect(body.blocks.map((b) => b.name)).toEqual(["hero", "prose", "divider"])
  })

  it("refuses a Blocks<T> member that is not a Block, rather than dropping it", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-block-not-a-block-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Block, Blocks, Model, UUID } from "@supatype/types"

export type HeroBlock = Block<"hero", { heading: string }>
export type Plain = { heading: string }

export type Page = Model<{
  id: UUID
  body: Blocks<HeroBlock | Plain>
}>
`,
      "utf8",
    )

    expect(() => extractSchemaAstFromTypes(schemaPath, dir)).toThrow(/"Plain" is not a Block/)
  })

  it("resolves type alias Nullable<T> = Optional<T>", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-alias-nullable-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Email, Optional } from "@supatype/types"

type Nullable<T> = Optional<T>

export type User = Model<{
  id: UUID
  email: Nullable<Email>
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const user = ast?.models.find((m) => m.name === "User")
    expect(user?.fields["email"]).toMatchObject({
      kind: "email",
      required: false,
    })
  })

  it("resolves multi-hop type aliases", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-alias-multihop-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Email, Optional } from "@supatype/types"

type Nullable<T> = Optional<T>
type A = Nullable<Email>
type B = A

export type User = Model<{ id: UUID; email: B }>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const user = ast?.models.find((m) => m.name === "User")
    expect(user?.fields["email"]).toMatchObject({
      kind: "email",
      required: false,
    })
  })

  it("resolves enum string-union type aliases", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-alias-enum-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID } from "@supatype/types"

type Status = "draft" | "published" | "archived"

export type Post = Model<{ id: UUID; status: Status }>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    expect(ast?.models[0]?.fields["status"]).toMatchObject({
      kind: "enum",
      values: ["draft", "published", "archived"],
    })
  })

  it("resolves import renames of @supatype/types primitives", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-import-rename-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Email, Optional as Maybe } from "@supatype/types"

export type User = Model<{ id: UUID; email: Maybe<Email> }>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const user = ast?.models.find((m) => m.name === "User")
    expect(user?.fields["email"]).toMatchObject({
      kind: "email",
      required: false,
    })
  })

  it("resolves cross-file type aliases via local import", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-cross-file-alias-"))
    dirs.push(dir)
    writeFileSync(
      join(dir, "field-types.ts"),
      `
import type { Optional } from "@supatype/types"

export type Nullable<T> = Optional<T>
`,
      "utf8",
    )
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Email } from "@supatype/types"
import type { Nullable } from "./field-types"

export type User = Model<{ id: UUID; email: Nullable<Email> }>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const user = ast?.models.find((m) => m.name === "User")
    expect(user?.fields["email"]).toMatchObject({
      kind: "email",
      required: false,
    })
  })

  it("resolves import rename of a local type alias", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-rename-local-alias-"))
    dirs.push(dir)
    writeFileSync(
      join(dir, "field-types.ts"),
      `
import type { Optional } from "@supatype/types"

export type Nullable<T> = Optional<T>
`,
      "utf8",
    )
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Email } from "@supatype/types"
import type { Nullable as MaybeNull } from "./field-types"

export type User = Model<{ id: UUID; email: MaybeNull<Email> }>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const user = ast?.models.find((m) => m.name === "User")
    expect(user?.fields["email"]).toMatchObject({
      kind: "email",
      required: false,
    })
  })

  it("resolves conditional type aliases via type checker", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-conditional-alias-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Email, Optional } from "@supatype/types"

type NullableStr<T> = T extends string ? Optional<T> : T

export type User = Model<{ id: UUID; email: NullableStr<Email> }>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const user = ast?.models.find((m) => m.name === "User")
    expect(user?.fields["email"]).toMatchObject({
      kind: "email",
      required: false,
    })
  })

  it("resolves mapped type aliases as Model fields argument", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-mapped-fields-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Email, Optional } from "@supatype/types"

type AllOptional<T> = { [K in keyof T]: Optional<T[K]> }

export type User = Model<AllOptional<{ email: Email; name: string }>>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const user = ast?.models.find((m) => m.name === "User")
    expect(user?.fields["email"]).toMatchObject({ kind: "email", required: false })
    expect(user?.fields["name"]).toMatchObject({ kind: "text", required: false })
  })

  it("throws on unknown Supatype types instead of silently mapping to TEXT", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-unknown-type-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID } from "@supatype/types"

export type User = Model<{ id: UUID; email: SomeType }>
`,
      "utf8",
    )

    expect(() => extractSchemaAstFromTypes(schemaPath, dir)).toThrow(/Unknown Supatype type "SomeType"/)
  })

  it("throws on circular type alias chains", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-circular-alias-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID } from "@supatype/types"

type A = B
type B = A

export type User = Model<{ id: UUID; email: A }>
`,
      "utf8",
    )

    expect(() => extractSchemaAstFromTypes(schemaPath, dir)).toThrow(/circular alias chain/)
  })

  it("throws on TypeScript utility types used as field types", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-utility-type-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID } from "@supatype/types"

export type User = Model<{ id: UUID; email: NonNullable<string> }>
`,
      "utf8",
    )

    expect(() => extractSchemaAstFromTypes(schemaPath, dir)).toThrow(/Unknown Supatype type "NonNullable"/)
  })
  // Regression: access factored into a shared type alias silently produced NO
  // rules, so every model using the pattern was published without RLS.
  it("resolves model access from a shared type alias in another file", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-access-alias-"))
    dirs.push(dir)
    writeFileSync(
      join(dir, "shared.ts"),
      `
import type { Public, Role } from "@supatype/types"

export type CmsPublicReadAdminWrite = {
  read: Public
  create: Role<"admin">
  update: Role<"admin">
  delete: Role<"admin">
}
`,
      "utf8",
    )
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID } from "@supatype/types"
import type { CmsPublicReadAdminWrite } from "./shared.js"

export type Article = Model<{ id: UUID; title: string }, {
  tableName: "articles"
  access: CmsPublicReadAdminWrite
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const access = modelAccess(ast?.models.find((m) => m.name === "Article"))
    expect(access).toEqual({
      read: { type: "public" },
      create: { type: "role", roles: ["admin"] },
      update: { type: "role", roles: ["admin"] },
      delete: { type: "role", roles: ["admin"] },
    })
  })

  it("resolves model access from an intersection of aliases", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-access-intersection-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Public, Role } from "@supatype/types"

type PublicRead = { read: Public }
type AdminWrite = { create: Role<"admin">; delete: Role<"admin"> }

export type Article = Model<{ id: UUID; title: string }, {
  access: PublicRead & AdminWrite
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const access = modelAccess(ast?.models.find((m) => m.name === "Article"))
    expect(Object.keys(access).sort()).toEqual(["create", "delete", "read"])
  })

  // The dangerous case: `const … as const` cannot express access (the rule names
  // are types), and silently ignoring it published an unprotected table.
  it("throws when model access cannot be resolved instead of dropping the rules", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-access-unresolvable-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID } from "@supatype/types"

export type Article = Model<{ id: UUID; title: string }, {
  access: typeof someRuntimeValue
}>
`,
      "utf8",
    )

    expect(() => extractSchemaAstFromTypes(schemaPath, dir)).toThrow(
      /Model "Article": could not resolve its `access` rules/,
    )
  })

  it("carries Decimal precision and scale through to the AST", () => {
    // `Decimal<10, 2>` used to extract as an unbounded NUMERIC: the engine renders `NUMERIC(p, s)`
    // from these two facts, and nothing read the type arguments. A money column silently lost its
    // constraint, which no error surfaced and no test caught.
    const dir = mkdtempSync(join(tmpdir(), "supatype-decimal-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Decimal, Model, UUID } from "@supatype/types"

export type Invoice = Model<{
  id: UUID
  total: Decimal<10, 2>
  rate: Decimal<5, 4>
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const invoice = ast?.models.find((m) => m.name === "Invoice")
    expect(invoice?.fields["total"]).toMatchObject({ kind: "decimal", precision: 10, scale: 2 })
    expect(invoice?.fields["rate"]).toMatchObject({ kind: "decimal", precision: 5, scale: 4 })
  })

  it("extracts Code and Currency as JSONB carrying their declared shape", () => {
    // Both were exported from `@supatype/types` and rejected by the extractor, so a schema using
    // either failed the push with "unknown type". Each carries two values, a language with its
    // source, an amount with its currency, so JSONB is the column that does not drop one.
    const dir = mkdtempSync(join(tmpdir(), "supatype-code-currency-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Code, Currency, Model, UUID } from "@supatype/types"

export type Snippet = Model<{
  id: UUID
  body: Code<"sql">
  anyLang: Code
  price: Currency<"USD">
  anyCurrency: Currency
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const snippet = ast?.models.find((m) => m.name === "Snippet")

    expect(snippet?.fields["body"]).toMatchObject({
      kind: "json",
      annotations: { db: { pgType: "JSONB" } },
      tsType: '{ lang: "sql"; source: string }',
    })
    expect(snippet?.fields["price"]).toMatchObject({
      kind: "json",
      annotations: { db: { pgType: "JSONB" } },
      tsType: '{ amount: string; code: "USD" }',
    })

    // Without a literal argument the currency is not known statically, so the row carries it.
    expect(snippet?.fields["anyLang"]).toMatchObject({ tsType: "{ lang: string; source: string }" })
    expect(snippet?.fields["anyCurrency"]).toMatchObject({ tsType: "{ amount: string; code: string }" })

    // Both are JSONB, so the column kind cannot tell Studio which editor to show. The `editor`
    // annotation is what separates a code snippet from a money amount from a raw JSON blob.
    expect(snippet?.fields["body"]).toMatchObject({ annotations: { platform: { editor: "code" } } })
    expect(snippet?.fields["price"]).toMatchObject({
      annotations: { platform: { editor: "currency" } },
    })
  })

  it("throws when bucket access cannot be resolved", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-bucket-access-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Bucket } from "@supatype/types"

export type Media = Bucket<"media", {
  access: typeof someRuntimeValue
}>
`,
      "utf8",
    )

    expect(() => extractSchemaAstFromTypes(schemaPath, dir)).toThrow(
      /Bucket "media": could not resolve its `access` rules/,
    )
  })

  it("emits structured validation bounds alongside the compiled check constraint", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-validation-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type {
  Model, Public, UUID, Int, Optional, MaxLength, MinLength, Between,
} from "@supatype/types"

export type Review = Model<{
  id: UUID
  headline: MaxLength<string, 120>
  body: MinLength<MaxLength<string, 4000>, 20>
  rating: Between<Int, 1, 5>
  note: Optional<string>
}, {
  access: { read: Public }
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const review = ast?.models.find((m) => m.name === "Review")
    expect(review).toBeDefined()

    expect(review?.fields["headline"]).toMatchObject({
      check: 'char_length("{name}") <= 120',
      validation: { maxLength: 120 },
    })

    // Stacked modifiers merge into one check and one validation object.
    expect(review?.fields["body"]).toMatchObject({
      validation: { maxLength: 4000, minLength: 20 },
    })
    expect(review?.fields["body"]?.["check"]).toContain('char_length("{name}") <= 4000')
    expect(review?.fields["body"]?.["check"]).toContain('char_length("{name}") >= 20')

    expect(review?.fields["rating"]).toMatchObject({
      kind: "integer",
      validation: { min: 1, max: 5 },
    })

    // A field with no constraint modifier carries no validation key at all.
    expect(review?.fields["note"]?.["validation"]).toBeUndefined()
  })

  it("carries Searchable through to the model's searchFields", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Optional, Searchable, Public } from "@supatype/types"

export type Article = Model<{
  id: UUID
  title: Searchable<string>
  subtitle: Optional<Searchable<string>>
  views: number
}, {
  access: { read: Public }
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const article = ast?.models.find((m) => m.name === "Article")

    // The flag reaches the field, and the model gains the list Studio reads to decide whether to
    // render its search box at all. This used to be dropped on the floor by the extractor.
    expect(article?.fields["title"]?.annotations?.platform?.searchable).toBe(true)
    expect(article?.annotations.platform.searchFields).toEqual(["title", "subtitle"])
    expect(article?.fields["views"]?.annotations?.platform?.searchable).toBeUndefined()

    // Unwrapping still happens: Searchable<string> is a text column, not a wrapper type.
    expect(article?.fields["title"]).toMatchObject({ kind: "text" })
    expect(article?.fields["subtitle"]).toMatchObject({ kind: "text", required: false })
  })

  it("lets a model order its search fields explicitly", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Searchable, Public } from "@supatype/types"

export type Person = Model<{
  id: UUID
  email: Searchable<string>
  name: string
}, {
  searchable: ["name"]
  access: { read: Public }
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const person = ast?.models.find((m) => m.name === "Person")

    // The declared order wins, because the list view filters on the first entry, and a field
    // flagged but unlisted still follows rather than being lost.
    expect(person?.annotations.platform.searchFields).toEqual(["name", "email"])
  })

  it("refuses a searchable column that is not a field", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Public } from "@supatype/types"

export type Widget = Model<{
  id: UUID
  label: string
}, {
  searchable: ["lable"]
  access: { read: Public }
}>
`,
      "utf8",
    )

    // A typo here used to compile and produce a model with no search at all. Naming the column
    // and the alternatives is the whole point: the failure is otherwise invisible.
    expect(() => extractSchemaAstFromTypes(schemaPath, dir)).toThrow(/"lable"/)
  })

  it("omits searchFields entirely when nothing is searchable", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Public } from "@supatype/types"

export type Event = Model<{
  id: UUID
  name: string
}, {
  access: { read: Public }
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const event = ast?.models.find((m) => m.name === "Event")
    expect(event?.annotations.platform.searchFields).toBeUndefined()
  })
})

describe("the pg type an asset column claims", () => {
  it("says JSONB, like the engine and the live column", () => {
    // The extractor annotated image and file as TEXT, while this package's own DEFAULT_DB_BY_KIND,
    // the engine's default, and the actual column in every pushed project all say JSONB. The
    // engine honours an explicit annotation, so this was one code path away from creating a text
    // column and then writing a JSON object into it.
    const dir = mkdtempSync(join(tmpdir(), "supatype-asset-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, ImageAsset, FileAsset, Optional, Public } from "@supatype/types"

export type Speaker = Model<{
  id: UUID
  headshot: Optional<ImageAsset>
  handout: Optional<FileAsset>
}, {
  access: { read: Public }
}>
`,
      "utf8",
    )

    const ast = extractSchemaAstFromTypes(schemaPath, dir)
    const speaker = ast?.models.find((m) => m.name === "Speaker")
    expect(speaker?.fields["headshot"]?.annotations?.db?.pgType).toBe("JSONB")
    expect(speaker?.fields["handout"]?.annotations?.db?.pgType).toBe("JSONB")
  })
})

/**
 * A role or owner argument is read as the string literal it is, never by stripping quote characters
 * from its source text. Stripping turned `Role<"o'brien">` into the role `obrien`, a different role
 * that the intended one is then denied as (E26).
 */
describe("access rule arguments", () => {
  function accessOf(rule: string): Record<string, unknown> {
    const dir = mkdtempSync(join(tmpdir(), "supatype-rule-args-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `
import type { Model, UUID, Public, Role, BucketRole, Owner, OwnerFrom } from "@supatype/types"

export type Note = Model<{
  id: UUID
  author_id: UUID
}, {
  access: { read: Public; update: ${rule} }
}>
`,
      "utf8",
    )
    return modelAccess(extractSchemaAstFromTypes(schemaPath, dir)?.models.find((m) => m.name === "Note"))
  }

  it("reads a role name from its literal", () => {
    expect(accessOf(`Role<"editor">`)["update"]).toEqual({ type: "role", roles: ["editor"] })
    expect(accessOf(`Role<'editor'>`)["update"]).toEqual({ type: "role", roles: ["editor"] })
  })

  it("refuses a role name containing a quote rather than changing it", () => {
    expect(() => accessOf(`Role<"o'brien">`)).toThrow(/role name "o'brien".*quote/i)
    expect(() => accessOf(`Role<'say "hi"'>`)).toThrow(/quote/i)
  })

  it("refuses a role argument that is not a string literal", () => {
    expect(() => accessOf(`Role<string>`)).toThrow(/Role<>.*string literal/)
  })

  it("reads Owner and OwnerFrom fields from their literals", () => {
    expect(accessOf(`Owner<"author_id">`)["update"]).toEqual({ type: "owner", field: "author_id" })
    expect(accessOf(`OwnerFrom<"author_id">`)["update"]).toEqual({ type: "owner", field: "author_id" })
  })

  it("refuses an Owner or OwnerFrom argument that is not a string literal", () => {
    expect(() => accessOf(`Owner<string>`)).toThrow(/Owner<>.*string literal/)
    expect(() => accessOf(`OwnerFrom<string>`)).toThrow(/OwnerFrom<>.*string literal/)
  })
})

describe("fields stored as jsonb by fallback", () => {
  function extractWarnings(fields: string): readonly string[] {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `import type { Model, UUID, JSON } from "@supatype/types"\nexport type Bid = Model<{ id: UUID\n${fields} }>\n`,
    )
    return extractSchemaAstFromTypes(schemaPath, dir)?.warnings ?? []
  }

  it("warns for a single string literal, naming the model, the field and the type", () => {
    const warnings = extractWarnings(`  kind: "outbid"\n`)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('Field "Bid.kind"')
    expect(warnings[0]).toContain('"outbid"')
    expect(warnings[0]).toContain("jsonb")
  })

  it("says nothing for types that have a column type", () => {
    expect(extractWarnings(`  title: string\n  count: number\n  meta: JSON\n  kind: "a" | "b"\n`)).toEqual([])
  })
})

describe("field write rule wider than its read rule", () => {
  function warningsFor(rules: string): readonly string[] {
    const dir = mkdtempSync(join(tmpdir(), "supatype-types-"))
    dirs.push(dir)
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(
      schemaPath,
      `import type { Model, UUID, Owner, Role, Public, LoggedIn } from "@supatype/types"\n` +
        `export type Task = Model<{ id: UUID\n  owner_id: UUID\n  internal_score: number }, { access: { read: Public; fields: { internal_score: ${rules} } } }>\n`,
    )
    return extractSchemaAstFromTypes(schemaPath, dir)?.warnings ?? []
  }

  it("warns when only the read rule narrows the write rule", () => {
    const warnings = warningsFor(`{ read: Role<"admin">; write: Owner<"owner_id"> }`)
    expect(warnings).toEqual([
      'Model "Task": field internal_score can only be written by callers who can also read it, ' +
        'so its write rule (Owner<"owner_id">) applies only together with its read rule (Role<"admin">). ' +
        "A hook that sets it on another caller's write is refused.",
    ])
  })

  it("says nothing when the rules are equal", () => {
    expect(warningsFor(`{ read: Owner<"owner_id">; write: Owner<"owner_id"> }`)).toEqual([])
  })

  it("says nothing when read is Public or LoggedIn", () => {
    expect(warningsFor(`{ read: Public; write: Owner<"owner_id"> }`)).toEqual([])
    expect(warningsFor(`{ read: LoggedIn; write: Role<"admin"> }`)).toEqual([])
  })
})
