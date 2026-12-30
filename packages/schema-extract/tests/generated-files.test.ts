/** The files Cloud's compile Job prints: the generated client beside the AST, and models.ts on request. */
import { readFileSync } from "node:fs"
import { isJsonObject } from "@supatype/shared"
import { describe, expect, it } from "vitest"
import { generateProjectClient } from "../src/client-generator.js"
import { answerRequest, compileSchema } from "../src/compile.js"
import { clientBeside, MAX_GENERATED_BYTES } from "../src/generated-files.js"

const ENTRY = "supatype/schema/index.ts"

/** A template's file as text with `\n` endings, however it was checked out. */
const templateFile = (template: string, path: string): string =>
  readFileSync(new URL(`../../../templates/builder/${template}/${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n")

const requestFor = (template: string, extra: Record<string, unknown> = {}) => ({
  entry: ENTRY,
  files: [{ path: ENTRY, content: templateFile(template, ENTRY) }],
  ...extra,
})

function compiled(raw: unknown) {
  const outcome = compileSchema(raw)
  if (!outcome.ok) throw new Error(outcome.message)
  return outcome
}

describe("the generated client beside the AST", () => {
  it.each(["web-app", "brochure", "mobile"])("is the %s template's client.ts, byte for byte", (template) => {
    expect(compiled(requestFor(template, { generate: true })).client).toBe(templateFile(template, "supatype/generated/client.ts"))
  })

  it("is printed only for a request that asks", () => {
    expect(compiled(requestFor("web-app"))).not.toHaveProperty("client")
  })

  it("is not changed by the settings added to the AST after the compile", () => {
    const { ast, client } = compiled(requestFor("web-app", { generate: true }))
    if (!isJsonObject(ast)) throw new Error("no AST")
    const settled = { ...ast, publishing: { draftVisibility: ["admin"] }, realtime: { channels: "closed" }, studio: { adminRoles: ["x"] } }
    expect(generateProjectClient(settled)).toBe(client)
  })

  it("is left out when it is too large to print", () => {
    const fields = Object.fromEntries([["id", { kind: "uuid", primaryKey: true }], ["x".repeat(MAX_GENERATED_BYTES), { kind: "text" }]])
    expect(clientBeside({ models: [{ name: "Big", fields }] })).toEqual({})
  })
})

describe("a models-only request", () => {
  const ast = { models: [{ name: "Task", fields: { owner: { kind: "relation", target: "supatype:user", cardinality: "belongsTo" } } }] }
  const admin = {
    version: 1,
    models: [{
      name: "Task", tableName: "task", label: null, labelPlural: null, primaryKey: ["id"],
      fields: [{ name: "owner", label: "Owner", widget: "relation", options: { target: "user", foreignKey: "owner_id" } }],
    }],
  }

  it("prints models.ts from the admin document, system targets restored", () => {
    const answer = answerRequest({ files: [], models: { admin: structuredClone(admin), ast } })
    expect(answer).toMatchObject({ ok: true, modelsOnly: true })
    const models = "models" in answer ? String(answer.models) : ""
    expect(models).toContain("export const models = {")
    expect(models).toContain('"labelPlural": "Tasks"')
    expect(models).toContain('"target": "supatype:user"')
  })

  it("is refused without both an admin document and an AST", () => {
    expect(answerRequest({ files: [], models: { admin } })).toMatchObject({ ok: false, error: "compile_failed" })
  })
})
