import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { manifestMcpApp } from "@supatype/schema-extract/mcp-app-manifest"
import { manifestMaps } from "../src/model-hooks.js"
import { validateProjectConfig, type SupatypeProjectConfig } from "../src/project-config.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"
import { extractSchemaAstFromTypes } from "@supatype/schema-extract/type-extractor"

// The manifest's `mcp_app` key is a wire format read by the server that serves the app MCP
// (contract section 2). Absent means off, so a project that has not turned it on carries no key.

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function schemaAst(body: string): ReturnType<typeof extractSchemaAstFromTypes> {
  const dir = mkdtempSync(join(tmpdir(), "supatype-mcp-manifest-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(
    schemaPath,
    `import type { LoggedIn, Model, NaturalKey, Optional, Owner, PrimaryKey, Role, SupatypeAuthUserId, Timestamp, UUID } from "@supatype/types"\n${body}\n`,
    "utf8",
  )
  return extractSchemaAstFromTypes(schemaPath, dir)
}

const config = (mcp?: unknown, schema?: unknown): SupatypeProjectConfig =>
  validateProjectConfig(
    {
      project: { name: "acme" },
      server: { mode: "standalone" },
      app: { mode: "none" },
      database: { provider: "docker" },
      versions: { postgres: "17.2", deno: DENO_RELEASE_PIN },
      ...(mcp !== undefined && { mcp }),
      ...(schema !== undefined && { schema }),
    },
    "supatype.config.ts",
  )

const ON = { app: { enabled: true, name: "Acme Tasks", instructions: "Manage tasks.", consentUrl: "https://app.acme.com/oauth/consent" } }

const task = (mcpFields: string): string => `
export type Task = Model<{
  id: UUID
  owner_id: SupatypeAuthUserId
  title: string
  status: "open" | "done" | "archived"
  due_on: Optional<string>
  internal_score: Optional<number>
  created_at: Timestamp
}, {
  access: {
    read: Owner<"owner_id">
    create: Owner<"owner_id">
    update: Owner<"owner_id">
    delete: Owner<"owner_id">
    fields: { internal_score: { read: Role<"admin"> } }
  }
  mcp: {
    description: "A to-do item that belongs to the signed-in user"
    expose: ["read", "create", "update"]
    toolPrefix: "task"
    ${mcpFields}
  }
}>`

const TASK = task(`fields: {
      only: ["id", "owner_id", "title", "status", "due_on", "internal_score", "created_at"]
      describe: { status: "open, done or archived" }
    }`)

/** The app MCP entry's models, or none when it is off. */
function modelsOf(app: ReturnType<typeof manifestMcpApp>): Array<{ model: string; fields: Array<{ name: string }> }> {
  return "models" in app ? app.models : []
}

describe("manifestMcpApp", () => {
  it("is empty when mcp.app is not enabled, however many models carry an mcp block", () => {
    const ast = schemaAst(TASK)
    expect(manifestMcpApp(ast, config())).toEqual({})
    expect(manifestMcpApp(ast, config({ app: { enabled: false } }))).toEqual({})
  })

  it("writes the project settings and one entry per model with an mcp block", () => {
    const ast = schemaAst(`${TASK}
export type Note = Model<{ id: UUID; body: string }, { access: { read: LoggedIn } }>`)
    const app = manifestMcpApp(ast, config(ON))
    expect(app).toMatchObject({
      enabled: true,
      name: "Acme Tasks",
      instructions: "Manage tasks.",
      consent_url: "https://app.acme.com/oauth/consent",
      dynamic_registration: true,
      disabled_operations: {},
    })
    expect(modelsOf(app).map((model) => model.model)).toEqual(["Task"])
  })

  it("leaves name, instructions and consent_url out when the config sets none, and honours dynamicRegistration", () => {
    const app = manifestMcpApp(schemaAst(TASK), config({ app: { enabled: true, dynamicRegistration: false } }))
    expect(app).toEqual({ enabled: true, dynamic_registration: false, disabled_operations: {}, models: modelsOf(app) })
  })

  it("describes the model: table, schema, prefix, operations, key, delete confirmation and versions", () => {
    const app = manifestMcpApp(schemaAst(TASK), config(ON, { pg_schema: "app" }))
    expect(modelsOf(app)[0]).toMatchObject({
      model: "Task",
      schema: "app",
      table: "task",
      description: "A to-do item that belongs to the signed-in user",
      tool_prefix: "task",
      operations: ["read", "create", "update"],
      key: ["id"],
      confirm_delete: true,
      versions: false,
    })
  })

  it("types each field and says what an agent may read, write and must supply", () => {
    const fields = modelsOf(manifestMcpApp(schemaAst(TASK), config(ON)))[0]?.fields ?? []
    const byName = Object.fromEntries(fields.map((field) => [field.name, field]))
    expect(fields.map((field) => field.name)).toEqual(["id", "owner_id", "title", "status", "due_on", "internal_score", "created_at"])
    // A generated key and an owner column are the server's to fill.
    expect(byName["id"]).toEqual({ name: "id", type: "uuid", readable: true, writable: false, required: false, enum: null, description: null })
    expect(byName["owner_id"]).toMatchObject({ writable: false, required: false })
    expect(byName["title"]).toMatchObject({ type: "text", writable: true, required: true })
    expect(byName["status"]).toEqual({
      name: "status",
      type: "text",
      readable: true,
      writable: true,
      required: true,
      enum: ["open", "done", "archived"],
      description: "open, done or archived",
    })
    expect(byName["due_on"]).toMatchObject({ writable: true, required: false })
    // A field with a read rule can come back null.
    expect(byName["internal_score"]).toMatchObject({ readable: false, writable: true, required: false })
    expect(byName["created_at"]).toMatchObject({ type: "timestamptz", writable: false })
  })

  it("holds only the fields in fields.only, in schema order", () => {
    const ast = schemaAst(task('fields: { only: ["created_at", "id", "title"] }'))
    expect(modelsOf(manifestMcpApp(ast, config(ON)))[0]?.fields.map((field) => field.name)).toEqual(["id", "title", "created_at"])
  })

  it("holds every field the API returns when there is no fields.only", () => {
    expect(modelsOf(manifestMcpApp(schemaAst(task("")), config(ON)))[0]?.fields).toHaveLength(7)
  })

  it("says a versioned model has versions, and lifts the delete confirmation when asked", () => {
    const ast = schemaAst(`
export type Page = Model<{ id: UUID; title: string }, {
  versions: true
  access: { read: LoggedIn; update: Role<"editor">; delete: Role<"editor"> }
  mcp: { description: "A page"; expose: ["read", "publish", "delete"]; confirmDelete: false }
}>`)
    expect(modelsOf(manifestMcpApp(ast, config(ON)))[0]).toMatchObject({ versions: true, confirm_delete: false, operations: ["read", "publish", "delete"] })
  })

  it("takes the key from the field marked as the key, which a caller must supply on create", () => {
    const ast = schemaAst(`
export type Tag = Model<{ slug: NaturalKey<string>; label: string }, {
  access: { read: LoggedIn; create: Role<"editor"> }
  mcp: { description: "A tag"; expose: ["read", "create"] }
}>`)
    const model = modelsOf(manifestMcpApp(ast, config(ON)))[0]
    expect(model).toMatchObject({ key: ["slug"] })
    expect(model?.fields[0]).toMatchObject({ name: "slug", writable: true, required: true })
  })

  it("lists every field of a composite key, in declared order, so a record is addressed by all of them", () => {
    const ast = schemaAst(`
export type Membership = Model<{ org: PrimaryKey<UUID>; seat: PrimaryKey<string>; note: string }, {
  access: { read: LoggedIn; update: Role<"editor">; delete: Role<"editor"> }
  mcp: { description: "A membership"; expose: ["read", "update", "delete"] }
}>`)
    expect(modelsOf(manifestMcpApp(ast, config(ON)))[0]).toMatchObject({ key: ["org", "seat"] })
  })
})

describe("manifestMaps", () => {
  it("carries mcp_app beside the other maps, empty when the app MCP is off", () => {
    const ast = schemaAst(TASK)
    expect(manifestMaps(ast, config(ON)).mcp_app).toMatchObject({ enabled: true })
    expect(manifestMaps(ast, config()).mcp_app).toEqual({})
  })
})

describe("mcp_app.limits", () => {
  it("writes the configured limits under their manifest names, only the ones set", () => {
    const app = manifestMcpApp(schemaAst(TASK), config({ app: { enabled: true, limits: { perUserInFlight: 1, perProjectInFlight: 20 } } }))
    expect(app).toMatchObject({ limits: { per_user_in_flight: 1, per_project_in_flight: 20 } })
    if (!("limits" in app)) throw new Error("the manifest carries no limits key")
    expect(app.limits).not.toHaveProperty("per_user_per_minute")
  })

  it("leaves the key out when the config sets none", () => {
    expect(manifestMcpApp(schemaAst(TASK), config(ON))).not.toHaveProperty("limits")
  })
})

describe("mcp_app field kinds", () => {
  const PAGE = `
type Hero = Block<"hero", { heading: string }>
type Quote = Block<"quote", { text: string }>
export type Page = Model<{
  id: UUID
  title: string
  intro: RichText
  body: RichText<Hero | Quote>
  sections: Blocks<Hero>
  empty: Blocks<Quote>
}, {
  access: { read: LoggedIn }
  mcp: { description: "Pages", expose: ["read"], toolPrefix: "page" }
}>`

  const pageFields = (): Record<string, unknown> => {
    const ast = schemaAst(`import type { Block, Blocks, RichText } from "@supatype/types"\n${PAGE}`)
    const fields = modelsOf(manifestMcpApp(ast, config(ON)))[0]?.fields ?? []
    return Object.fromEntries(fields.map((field) => [field.name, field]))
  }

  it("names a rich text field's kind, and the blocks it allows when it allows any", () => {
    const fields = pageFields()
    expect(fields["intro"]).toMatchObject({ kind: "richText" })
    expect(fields["intro"]).not.toHaveProperty("blocks")
    expect(fields["body"]).toMatchObject({ kind: "richText", blocks: ["hero", "quote"] })
  })

  it("names a blocks field's kind and its block names", () => {
    expect(pageFields()["sections"]).toMatchObject({ kind: "blocks", blocks: ["hero"] })
  })

  it("adds nothing to any other field", () => {
    const fields = pageFields()
    expect(fields["id"]).not.toHaveProperty("kind")
    expect(fields["title"]).not.toHaveProperty("kind")
    expect(fields["title"]).not.toHaveProperty("blocks")
  })
})
