import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { extractSchemaAstFromTypes } from "../src/type-extractor.js"

// `mcp` is declared on the model because the checks that keep an agent from being handed something
// by accident need the access rules and the fields, which sit in the same object. The push refuses
// what the app MCP could not honour, naming the model and saying why.

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function extract(body: string): ReturnType<typeof extractSchemaAstFromTypes> {
  const dir = mkdtempSync(join(tmpdir(), "supatype-mcp-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(
    schemaPath,
    `
import type {
  LoggedIn, Model, Optional, Owner, PrimaryKey, Public, Role, SupatypeAuthUserId, Timestamp, UUID,
} from "@supatype/types"

${body}
`,
    "utf8",
  )
  return extractSchemaAstFromTypes(schemaPath, dir)
}

const mcpOf = (ast: ReturnType<typeof extractSchemaAstFromTypes>, index = 0): unknown =>
  ast?.models[index]?.annotations.platform.mcp

const OWNED = `
export type Task = Model<{
  id: UUID
  owner_id: SupatypeAuthUserId
  title: string
  status: "open" | "done"
  internal_score: Optional<number>
}, {
  access: { read: Owner<"owner_id">; create: Owner<"owner_id">; update: Owner<"owner_id">; delete: Owner<"owner_id"> }
  MCP
}>`

const owned = (mcp: string): string => OWNED.replace("MCP", mcp)

describe("the declaration itself", () => {
  it("carries every setting through", () => {
    const ast = extract(
      owned(`mcp: {
    description: "A to-do item"
    expose: ["read", "create", "update"]
    toolPrefix: "task"
    fields: { only: ["id", "title", "status"]; describe: { status: "open or done" } }
    confirmDelete: false
  }`),
    )
    expect(mcpOf(ast)).toEqual({
      description: "A to-do item",
      expose: ["read", "create", "update"],
      toolPrefix: "task",
      fields: { only: ["id", "title", "status"], describe: { status: "open or done" } },
      confirmDelete: false,
    })
  })

  it("keeps only what was declared", () => {
    const ast = extract(owned(`mcp: { description: "A to-do item"; expose: ["read"] }`))
    expect(mcpOf(ast)).toEqual({ description: "A to-do item", expose: ["read"] })
  })

  it("is absent when the model declares none, which is what keeps it off the MCP", () => {
    expect(mcpOf(extract(owned("")))).toBeUndefined()
  })

  it("accepts delete when the model has a delete rule, and publish on a versioned model with an update rule", () => {
    expect(mcpOf(extract(owned(`mcp: { description: "d"; expose: ["read", "delete"] }`)))).toBeDefined()
    const versioned = extract(`
export type Page = Model<{ id: UUID; title: string }, {
  versions: true
  access: { read: LoggedIn; update: Role<"editor"> }
  mcp: { description: "A page"; expose: ["read", "publish"] }
}>`)
    expect(mcpOf(versioned)).toEqual({ description: "A page", expose: ["read", "publish"] })
  })

  it("allows a read of a public model, since the MCP always asks for a sign-in", () => {
    const ast = extract(`
export type Post = Model<{ id: UUID; title: string }, { access: { read: Public }; mcp: { description: "p"; expose: ["read"] } }>`)
    expect(mcpOf(ast)).toBeDefined()
  })
})

describe("what push refuses", () => {
  it("a model with no description", () => {
    expect(() => extract(owned(`mcp: { expose: ["read"] }`))).toThrow(
      'Model "Task": `mcp` needs a `description`, one or two sentences for the agent, so no tool goes out undescribed.',
    )
  })

  it("a model that exposes nothing", () => {
    expect(() => extract(owned(`mcp: { description: "d"; expose: [] }`))).toThrow(
      'Model "Task": `mcp.expose` lists no operation, so it would have no tools. List at least one of read, create, update, delete, publish.',
    )
  })

  it("an operation that does not exist", () => {
    expect(() => extract(owned(`mcp: { description: "d"; expose: ["archive"] }`))).toThrow(
      'Model "Task": `mcp.expose` names "archive", which is not an operation (read, create, update, delete, publish).',
    )
  })

  it("an operation the model has no access rule for", () => {
    expect(() =>
      extract(`
export type Task = Model<{ id: UUID; title: string }, {
  access: { read: LoggedIn }
  mcp: { description: "d"; expose: ["read", "delete"] }
}>`),
    ).toThrow('Model "Task": exposes delete over MCP but has no delete rule, so every call would be denied.')
  })

  it("a model with no access at all", () => {
    expect(() =>
      extract(`
export type Task = Model<{ id: UUID; title: string }, { mcp: { description: "d"; expose: ["read"] } }>`),
    ).toThrow('Model "Task": has an `mcp` block but no `access` rules, so it is not reachable through the API and the MCP could not serve it.')
  })

  it("a create or update the model leaves Public", () => {
    const anonymous = (op: string): string => `
export type Note = Model<{ id: UUID; body: string }, {
  access: { read: Public; ${op}: Public }
  mcp: { description: "d"; expose: ["${op}"] }
}>`
    expect(() => extract(anonymous("create"))).toThrow(
      'Model "Note": exposes create over MCP while its create rule is Public. An anonymous write is a deliberate app choice; handing it to every agent is not something to do by accident. Give the rule an owner or a role, or drop create from `mcp.expose`.',
    )
    expect(() => extract(anonymous("update"))).toThrow('Model "Note": exposes update over MCP while its update rule is Public.')
  })

  it("publish on a model without versions", () => {
    expect(() => extract(owned(`mcp: { description: "d"; expose: ["publish"] }`))).toThrow(
      'Model "Task": exposes publish over MCP but has no `versions`, so there is nothing to publish.',
    )
  })

  it("fields.only or fields.describe naming a field the model does not have", () => {
    expect(() => extract(owned(`mcp: { description: "d"; expose: ["read"]; fields: { only: ["id", "nope"] } }`))).toThrow(
      'Model "Task": `mcp.fields.only` names "nope", which is not a field of the model.',
    )
    expect(() => extract(owned(`mcp: { description: "d"; expose: ["read"]; fields: { describe: { nope: "x" } } }`))).toThrow(
      'Model "Task": `mcp.fields.describe` names "nope", which is not a field of the model.',
    )
  })

  it("a fields.only that leaves out the key a tool needs to find a record", () => {
    expect(() => extract(owned(`mcp: { description: "d"; expose: ["read"]; fields: { only: ["title"] } }`))).toThrow(
      'Model "Task": `mcp.fields.only` leaves out the key "id", which read needs to find a record. Add "id" to the list.',
    )
    // A create alone needs no key.
    expect(mcpOf(extract(owned(`mcp: { description: "d"; expose: ["create"]; fields: { only: ["title"] } }`)))).toBeDefined()
  })

  it("a fields.only that names one field of a composite key, leaving out the rest", () => {
    const body = `
export type Membership = Model<{ org: PrimaryKey<UUID>; seat: PrimaryKey<string>; note: string }, {
  access: { read: LoggedIn; update: Role<"editor"> }
  mcp: { description: "d"; expose: ["update"]; fields: { only: ["org", "note"] } }
}>`
    expect(() => extract(body)).toThrow(
      'Model "Membership": `mcp.fields.only` leaves out the key "seat", which update needs to find a record. Add "seat" to the list.',
    )
  })

  it("a setting it cannot read, rather than exposing more than was meant", () => {
    const unreadable = (setting: string): string => owned(`mcp: { description: "d"; expose: ["read"]; ${setting} }`)
    const refusal = (setting: string): string =>
      `Model "Task": \`mcp.${setting}\` could not be read. Write it as a literal, as in the docs, so what the agent can see is exactly what you declared.`
    expect(() => extract(unreadable("fields: { only: string[] }"))).toThrow(refusal("fields.only"))
    expect(() => extract(unreadable("confirmDelete: true"))).toThrow(refusal("confirmDelete"))
    expect(() => extract(unreadable("toolPrefix: string"))).toThrow(refusal("toolPrefix"))
  })

  it("a toolPrefix that is not a tool name, and two models sharing one", () => {
    expect(() => extract(owned(`mcp: { description: "d"; expose: ["read"]; toolPrefix: "my task" }`))).toThrow(
      'Model "Task": `mcp.toolPrefix` "my task" must be letters, digits and underscores, starting with a letter.',
    )
    expect(() =>
      extract(`
export type A = Model<{ id: UUID }, { access: { read: LoggedIn }; mcp: { description: "a"; expose: ["read"]; toolPrefix: "item" } }>
export type B = Model<{ id: UUID }, { access: { read: LoggedIn }; mcp: { description: "b"; expose: ["read"]; toolPrefix: "item" } }>`),
    ).toThrow('Models "A" and "B" both use the MCP tool prefix "item", so their tools would share names. Give one a different `mcp.toolPrefix`.')
  })
})
