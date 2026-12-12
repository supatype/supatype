import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { errorMessage } from "../src/error-message.js"
import type { ModelAstV2 } from "@supatype/schema-extract/schema-ast-v2"
import { extractSchemaAstFromTypes } from "@supatype/schema-extract/type-extractor"

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function extractModels(source: string): ModelAstV2[] {
  const dir = mkdtempSync(join(tmpdir(), "supatype-member-of-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(schemaPath, source, "utf8")
  return extractSchemaAstFromTypes(schemaPath, dir)?.models ?? []
}

function modelNamed(models: ModelAstV2[], name: string): ModelAstV2 {
  const found = models.find((m) => m.name === name)
  if (found === undefined) throw new Error(`no model ${name}`)
  return found
}

function extractError(source: string): string {
  try {
    extractModels(source)
  } catch (err: unknown) {
    return errorMessage(err)
  }
  throw new Error("the schema was accepted")
}

/** A members model with the given `membership` literal, plus a Doc guarded by `read`. */
function schema(membership: string, read: string): string {
  return `
import type { Model, UUID, Any, Role, Public, MemberOf } from "@supatype/types"

export type OrgMembers = Model<{
  id: UUID
  user_id: UUID
  org_id: UUID
  role: string
}, {
  membership: ${membership}
}>

export type Doc = Model<{
  id: UUID
  org_id: UUID
}, {
  access: { read: ${read} }
}>
`
}

const FULL = `{ user: "user_id", group: "org_id", role: "role", roles: ["member", "writer", "admin"] }`

describe("membership on a model", () => {
  it("reaches the engine as a model option, with the ranked roles in order", () => {
    const models = extractModels(schema(FULL, "Public"))
    expect(modelNamed(models, "OrgMembers").options["membership"]).toEqual({
      user: "user_id",
      group: "org_id",
      role: "role",
      roles: ["member", "writer", "admin"],
    })
    expect(modelNamed(models, "Doc").options).not.toHaveProperty("membership")
  })

  it("leaves role and roles out when there are none", () => {
    const models = extractModels(schema(`{ user: "user_id", group: "org_id" }`, "Public"))
    expect(modelNamed(models, "OrgMembers").options["membership"]).toEqual({ user: "user_id", group: "org_id" })
  })

  it.each([
    ["no user", `{ group: "org_id" }`, "`user`"],
    ["no group", `{ user: "user_id" }`, "`group`"],
    ["a role without roles", `{ user: "user_id", group: "org_id", role: "role" }`, "together"],
    ["roles without a role", `{ user: "user_id", group: "org_id", roles: ["a"] }`, "together"],
    ["empty roles", `{ user: "user_id", group: "org_id", role: "role", roles: [] }`, "at least one"],
    ["repeated roles", `{ user: "user_id", group: "org_id", role: "role", roles: ["a", "a"] }`, "more than once"],
    ["a non-literal user", `{ user: string, group: "org_id" }`, "membership.user"],
    ["roles that are not a tuple", `{ user: "user_id", group: "org_id", role: "role", roles: "a" }`, "tuple"],
  ])("refuses %s", (_name, membership, expected) => {
    const message = extractError(schema(membership, "Public"))
    expect(message).toContain("OrgMembers")
    expect(message).toContain(expected)
  })
})

describe("MemberOf<>", () => {
  it("parses a bare membership check", () => {
    const doc = modelNamed(extractModels(schema(FULL, `MemberOf<"org_id">`)), "Doc")
    expect(doc.annotations.platform.access["read"]).toEqual({ type: "memberOf", column: "org_id" })
  })

  it("parses a minimum role and an explicit members model", () => {
    const doc = modelNamed(
      extractModels(schema(FULL, `MemberOf<"org_id", "writer", "org_members">`)),
      "Doc",
    )
    expect(doc.annotations.platform.access["read"]).toEqual({
      type: "memberOf",
      column: "org_id",
      minRole: "writer",
      table: "org_members",
    })
  })

  it("takes the members model by table name even with no minimum role", () => {
    const doc = modelNamed(extractModels(schema(FULL, `MemberOf<"org_id", never, "org_members">`)), "Doc")
    expect(doc.annotations.platform.access["read"]).toEqual({
      type: "memberOf",
      column: "org_id",
      table: "org_members",
    })
  })

  it("composes with other rules", () => {
    const doc = modelNamed(
      extractModels(schema(FULL, `Any<[Role<"admin">, MemberOf<"org_id", "writer">]>`)),
      "Doc",
    )
    expect(doc.annotations.platform.access["read"]).toEqual({
      type: "any",
      rules: [
        { type: "role", roles: ["admin"] },
        { type: "memberOf", column: "org_id", minRole: "writer" },
      ],
    })
  })

  it.each([
    ["no arguments", "MemberOf", "needs a column"],
    ["a non-literal column", "MemberOf<string>", "needs a column"],
    ["a column that is not an identifier", `MemberOf<"org id">`, "not a valid column"],
    ["a non-literal role", `MemberOf<"org_id", string>`, "minimum role"],
    ["a quoted role", `MemberOf<"org_id", "a'b">`, "quote"],
    ["too many arguments", `MemberOf<"org_id", "writer", "org_members", "x">`, "at most three"],
  ])("refuses %s", (_name, rule, expected) => {
    const message = extractError(schema(FULL, rule))
    expect(message).not.toContain("Unknown access rule")
    expect(message).toContain(expected)
  })

  it("is not allowed in a model constraint, which cannot query another table", () => {
    const source = `
import type { Model, UUID, MemberOf } from "@supatype/types"
export type Doc = Model<{ id: UUID; org_id: UUID }, { constraints: [MemberOf<"org_id">] }>
`
    expect(extractError(source)).toContain("memberOf")
  })
})
