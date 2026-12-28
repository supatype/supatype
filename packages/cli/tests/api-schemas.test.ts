import { describe, it, expect } from "vitest"
import {
  apiSchemaList,
  apiSchemas,
  pgSchema,
  type SupatypeProjectConfig,
} from "../src/project-config.js"

/**
 * `PGRST_DB_SCHEMA` used to be a literal in two places, so `schema.pg_schema` was honoured by the
 * engine and ignored by the API: a project pushed into its own schema and then answered PGRST106 on
 * every request, with nothing in the output naming the setting responsible.
 */
const project = (schema?: SupatypeProjectConfig["schema"]): SupatypeProjectConfig => ({
  project: { name: "acme" },
  database: { provider: "docker" },
  server: { mode: "dev" },
  app: { mode: "none" },
  ...(schema !== undefined && { schema }),
})

describe("pgSchema", () => {
  it("defaults to public", () => {
    expect(pgSchema(project())).toBe("public")
    expect(pgSchema(project({}))).toBe("public")
  })

  it("ignores a blank pg_schema rather than emitting an empty identifier", () => {
    expect(pgSchema(project({ pg_schema: "   " }))).toBe("public")
  })
})

describe("apiSchemas", () => {
  it("reproduces the list self-host shipped before it was configurable", () => {
    expect(apiSchemaList(project())).toBe("public, supatype, graphql_public, auth")
  })

  it("is the same list for dev and self-host", () => {
    // Dev used to omit `auth`, so a request that worked against a self-hosted stack 404ed locally.
    expect(apiSchemas(project())).toContain("auth")
  })

  it("leads with the managed schema when pg_schema moves", () => {
    // First entry is what PostgREST serves as the default profile, so the managed schema has to
    // lead: otherwise unprefixed requests would resolve against `supatype`.
    expect(apiSchemaList(project({ pg_schema: "app" }))).toBe(
      "app, supatype, graphql_public, auth",
    )
  })

  it("does not repeat a stack schema the project has chosen to manage", () => {
    expect(apiSchemas(project({ pg_schema: "supatype" }))).toEqual([
      "supatype",
      "graphql_public",
      "auth",
    ])
  })

  it("lets an explicit list replace the whole thing, stack schemas included", () => {
    // The point of making the entire list configurable: dropping `supatype` is a supported way to
    // stop exposing Studio's views over REST.
    expect(apiSchemas(project({ pg_schema: "app", api_schemas: ["app"] }))).toEqual(["app"])
  })

  it("preserves the order given, since order selects the default profile", () => {
    expect(apiSchemaList(project({ api_schemas: ["reporting", "app"] }))).toBe("reporting, app")
  })

  it("falls back to the derived list when api_schemas is present but empty", () => {
    // An empty PGRST_DB_SCHEMA makes PostgREST refuse to start; a truncated config should not be
    // the reason the API is down.
    expect(apiSchemaList(project({ pg_schema: "app", api_schemas: [] }))).toBe(
      "app, supatype, graphql_public, auth",
    )
  })

  it("drops blank and duplicate entries", () => {
    expect(apiSchemas(project({ api_schemas: ["app", " ", "app", " reporting "] }))).toEqual([
      "app",
      "reporting",
    ])
  })
})

describe("apiSchemas with topics", () => {
  it("exposes the topics schema behind the managed one, so the generated topics.* functions are callable", () => {
    expect(apiSchemaList(project(), { topics: true })).toBe("public, topics, supatype, graphql_public, auth")
  })

  it("puts topics behind draft when both are declared", () => {
    expect(apiSchemaList(project(), { drafts: true, topics: true })).toBe(
      "public, draft, topics, supatype, graphql_public, auth",
    )
  })

  it("leaves the list alone when no topic is declared", () => {
    expect(apiSchemaList(project(), { topics: false })).toBe("public, supatype, graphql_public, auth")
  })

  it("still lets an explicit api_schemas win", () => {
    expect(apiSchemaList(project({ api_schemas: ["public"] }), { topics: true })).toBe("public")
  })
})

describe("apiSchemas with queues", () => {
  it("exposes the queues schema, so the generated queues.* functions are callable", () => {
    expect(apiSchemaList(project(), { queues: true })).toBe("public, queues, supatype, graphql_public, auth")
  })

  it("puts queues behind draft and topics when all are declared", () => {
    expect(apiSchemaList(project(), { drafts: true, topics: true, queues: true })).toBe(
      "public, draft, topics, queues, supatype, graphql_public, auth",
    )
  })

  it("leaves the list alone when no queue is declared, and leaves an explicit list as written", () => {
    expect(apiSchemaList(project(), { queues: false })).toBe("public, supatype, graphql_public, auth")
    expect(apiSchemaList(project({ api_schemas: ["public"] }), { queues: true })).toBe("public")
  })
})
