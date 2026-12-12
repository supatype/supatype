import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { manifestMcpApp } from "@supatype/schema-extract/mcp-app-manifest"
import { assertMcpToolFunctions } from "../src/mcp-tools.js"
import { mcpToolsModuleSource, writeMcpToolsModule } from "../src/mcp-tools-generator.js"
import { validateProjectConfig, type SupatypeProjectConfig } from "../src/project-config.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"
import { extractSchemaAstFromTypes } from "@supatype/schema-extract/type-extractor"

// Custom tools (app MCP phase 3, spec sections 2 to 4): what the extractor reads from an exported
// McpTool<>, every refusal of the 4.2 table with its message, and what reaches the manifest.

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

interface Project {
  dir: string
  extract: () => ReturnType<typeof extractSchemaAstFromTypes>
}

function project(body: string, files: Record<string, string> = {}): Project {
  const dir = mkdtempSync(join(tmpdir(), "supatype-mcp-tools-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(
    schemaPath,
    `import type { All, Any, LoggedIn, McpTool, Model, Not, Owner, Public, Role, SupatypeAuthUserId, Unique, UUID } from "@supatype/types"\n${body.includes("export type Task") ? "" : PLAIN_MODEL}\n${body}\n`,
    "utf8",
  )
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content, "utf8")
  }
  return { dir, extract: () => extractSchemaAstFromTypes(schemaPath, dir) }
}

/** A schema needs a model to extract at all; tests about tools alone get this one. */
const PLAIN_MODEL = `export type Note = Model<{ id: UUID; body: string }, { access: { read: LoggedIn } }>`

const TASK = `
export type Task = Model<{
  id: UUID
  external_id: Unique<string>
  owner_id: SupatypeAuthUserId
  title: string
}, {
  access: { read: Owner<"owner_id">; create: Owner<"owner_id">; update: Owner<"owner_id">; delete: Owner<"owner_id"> }
  mcp: { description: "A task"; expose: ["read", "create", "update"] }
}>`

/** An exported function tool, with `extra` members appended and any of the defaults replaced. */
function fnTool(extra = "", alias = "SummariseWeek"): string {
  const base: Record<string, string> = {
    name: `"summarise_week"`,
    description: `"Summarise the week"`,
    function: `"summarise-week"`,
    input: `{ since?: string }`,
    access: `LoggedIn`,
    readOnly: `true`,
  }
  const replaced = new Set(extra.split("\n").map((line) => line.trim().split(":")[0] ?? ""))
  const kept = Object.entries(base).filter(([key]) => !replaced.has(key)).map(([key, value]) => `  ${key}: ${value}`)
  return `export type ${alias} = McpTool<{\n${kept.join("\n")}\n${extra}\n}>`
}

const sqlTool = (extra = ""): string => `export type Impact = McpTool<{
  name: "entity_impact"
  description: "Which tasks depend on an entity"
  input: { entity_id: string }
  access: LoggedIn
  readOnly: true
${extra}
}>`

const refusal = (p: Project): string => {
  try {
    p.extract()
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
  return ""
}

describe("what a function tool becomes", () => {
  it("reads a declared function tool into the manifest entry", () => {
    const ast = project(`${TASK}\n${fnTool(`  describe: { since: "ISO date to start from" }`)}`).extract()
    expect(ast?.mcpTools).toEqual([
      {
        name: "summarise_week",
        description: "Summarise the week",
        backing: { kind: "function", function: "summarise-week" },
        input: {
          type: "object",
          properties: { since: { type: "string", description: "ISO date to start from" } },
          required: [],
          additionalProperties: false,
        },
        access: { kind: "logged_in" },
        read_only: true,
        destructive: false,
        confirm: false,
        max_output_bytes: 131072,
      },
    ])
    expect(ast?.mcp_tools).toBeUndefined()
  })

  it("types strings, numbers, booleans, literal unions, lists and objects", () => {
    const ast = project(
      fnTool(`  input: { a: string; b?: number; c: boolean; d: "x" | "y"; e: string[]; f: { g: number; h?: string } }`),
    ).extract()
    expect(ast?.mcpTools?.[0]?.input).toEqual({
      type: "object",
      properties: {
        a: { type: "string" },
        b: { type: "number" },
        c: { type: "boolean" },
        d: { type: "string", enum: ["x", "y"] },
        e: { type: "array", items: { type: "string" } },
        f: {
          type: "object",
          properties: { g: { type: "number" }, h: { type: "string" } },
          required: ["g"],
          additionalProperties: false,
        },
      },
      required: ["a", "c", "d", "e", "f"],
      additionalProperties: false,
    })
  })

  it("keeps declaration order, one entry per exported McpTool, and ignores one that is not exported", () => {
    const ast = project(
      `${TASK}\n${fnTool("", "First")}\n${fnTool(`  name: "second_tool"`, "Second")}\ntype Hidden = McpTool<{ name: "hidden" }>`,
    ).extract()
    expect(ast?.mcpTools?.map((tool) => tool.name)).toEqual(["summarise_week", "second_tool"])
  })

  it("encodes Any, All, Not and Role access", () => {
    const ast = project(fnTool(`  access: Any<[Role<"admin">, All<[LoggedIn, Not<Role<"banned">>]>]>`)).extract()
    expect(ast?.mcpTools?.[0]?.access).toEqual({
      kind: "any",
      rules: [
        { kind: "role", roles: ["admin"] },
        { kind: "all", rules: [{ kind: "logged_in" }, { kind: "not", rule: { kind: "role", roles: ["banned"] } }] },
      ],
    })
    expect(project(fnTool(`  access: Public`)).extract()?.mcpTools?.[0]?.access).toEqual({ kind: "public" })
  })

  it("confirms a destructive tool unless it says confirm: false", () => {
    const writing = `  readOnly: false\n  destructive: true`
    expect(project(fnTool(writing)).extract()?.mcpTools?.[0]).toMatchObject({ read_only: false, destructive: true, confirm: true })
    expect(project(fnTool(`${writing}\n  confirm: false`)).extract()?.mcpTools?.[0]).toMatchObject({ destructive: true, confirm: false })
  })

  it("takes maxOutputBytes", () => {
    expect(project(fnTool(`  maxOutputBytes: 1024`)).extract()?.mcpTools?.[0]?.max_output_bytes).toBe(1024)
  })
})

describe("the 4.2 refusals", () => {
  it.each([
    ["a name with a dash", fnTool(`  name: "summarise-week"`), `McpTool "summarise-week": the name must be letters, digits and underscores, at most 64 characters`],
    [
      "a name over 64 characters",
      fnTool(`  name: "${"a".repeat(65)}"`),
      `McpTool "${"a".repeat(65)}": the name must be letters, digits and underscores, at most 64 characters`,
    ],
    ["a name a model already uses", `${TASK}\n${fnTool(`  name: "task_list"`)}`, `McpTool "task_list": Task already has a tool with this name`],
    ["a name another custom tool uses", `${fnTool("", "A")}\n${fnTool("", "B")}`, `McpTool "summarise_week": the schema already has a tool with this name`],
    ["the name whoami", fnTool(`  name: "whoami"`), `McpTool "whoami": the app MCP already has a tool with this name`],
    ["no backing", fnTool(`  function: undefined`).replace("  function: undefined", ""), `McpTool "summarise_week": give one of function, sql or sqlFile`],
    ["a read-only flag that is not a literal", fnTool(`  readOnly: boolean`), `McpTool "summarise_week": readOnly must be true or false`],
    ["a non-JSON input", fnTool(`  input: { since: Date }`), `McpTool "summarise_week": input.since must be a string, number, boolean, list or object of those`],
    ["a non-JSON nested input", fnTool(`  input: { a: { b: () => void } }`), `McpTool "summarise_week": input.a.b must be a string, number, boolean, list or object of those`],
    [
      "Owner access",
      fnTool(`  access: Owner<"owner_id">`),
      `McpTool "summarise_week": Owner<> needs a record, and a tool has none. Use LoggedIn or Role<>`,
    ],
    [
      "Owner inside Any",
      fnTool(`  access: Any<[Role<"admin">, Owner<"owner_id">]>`),
      `McpTool "summarise_week": Owner<> needs a record, and a tool has none. Use LoggedIn or Role<>`,
    ],
    ["destructive on a read-only tool", fnTool(`  destructive: true`), `McpTool "summarise_week": a read-only tool cannot be destructive`],
    ["maxOutputBytes of zero", fnTool(`  maxOutputBytes: 0`), `McpTool "summarise_week": maxOutputBytes must be between 1 and 131072`],
    ["maxOutputBytes over the cap", fnTool(`  maxOutputBytes: 131073`), `McpTool "summarise_week": maxOutputBytes must be between 1 and 131072`],
    ["an inputTypes key that is not an input", sqlTool(`  inputTypes: { nope: "uuid" }\n  sql: "select 1"`), `McpTool "entity_impact": inputTypes.nope is not an input`],
  ])("refuses %s", (_label, body, message) => {
    expect(refusal(project(body))).toBe(message)
  })

  it("refuses a function tool whose directory has no index.ts, naming the file", () => {
    const p = project(fnTool())
    const ast = p.extract()
    const config = configFor(p.dir)
    expect(() => assertMcpToolFunctions(ast, config, p.dir)).toThrow(`McpTool "summarise_week": no functions/summarise-week/index.ts`)
    mkdirSync(join(p.dir, "functions", "summarise-week"), { recursive: true })
    writeFileSync(join(p.dir, "functions", "summarise-week", "index.ts"), "export default () => new Response()", "utf8")
    expect(() => assertMcpToolFunctions(ast, config, p.dir)).not.toThrow()
  })
})

describe("upsertKey", () => {
  const model = (mcp: string, fields = `external_id: Unique<string>`): string => `
export type Task = Model<{
  id: UUID
  ${fields}
  title: string
}, {
  access: { read: LoggedIn; create: LoggedIn; update: LoggedIn }
  mcp: { description: "A task"; ${mcp} }
}>`

  it("is carried on the model's mcp declaration", () => {
    const ast = project(model(`expose: ["read", "create", "update"]; upsertKey: "external_id"`)).extract()
    expect(ast?.models[0]?.annotations.platform.mcp).toMatchObject({ upsertKey: "external_id" })
  })

  it("is the primary key when that is what it names", () => {
    expect(() => project(model(`expose: ["create", "update"]; upsertKey: "id"`)).extract()).not.toThrow()
  })

  it.each([
    ["a field the model lacks", model(`expose: ["create", "update"]; upsertKey: "nope"`), `Model "Task": upsertKey "nope" is not a field`],
    ["a field that is not unique", model(`expose: ["create", "update"]; upsertKey: "title"`), `Model "Task": upsertKey "title" must be Unique<> or the primary key`],
    ["no update exposed", model(`expose: ["create"]; upsertKey: "external_id"`), `Model "Task": upsertKey needs create and update in expose`],
    ["no create exposed", model(`expose: ["update"]; upsertKey: "external_id"`), `Model "Task": upsertKey needs create and update in expose`],
    [
      "a model with versions",
      model(`expose: ["create", "update"]; upsertKey: "external_id"`).replace("mcp: {", "versions: true\n  mcp: {"),
      `Model "Task": upsertKey cannot be used on a model with versions: its records are written as drafts`,
    ],
    [
      "a field left out of fields.only",
      model(`expose: ["create", "update"]; upsertKey: "external_id"; fields: { only: ["id", "title"] }`),
      `Model "Task": upsertKey "external_id" must be an exposed field`,
    ],
  ])("refuses %s", (_label, body, message) => {
    expect(refusal(project(body))).toBe(message)
  })
})

function configFor(_dir: string): SupatypeProjectConfig {
  return validateProjectConfig({
    project: { name: "acme" },
    server: { mode: "standalone" },
    app: { mode: "none" },
    database: { provider: "docker" },
    versions: { postgres: "17.2", deno: DENO_RELEASE_PIN },
    mcp: { app: { enabled: true } },
  }, "supatype.config.ts")
}

describe("the manifest", () => {
  it("writes tools in schema order, with upsert_key on the model, and nothing when none is declared", () => {
    const p = project(
      `${TASK.replace(`expose: ["read", "create", "update"]`, `expose: ["read", "create", "update"]; upsertKey: "external_id"`)}\n${fnTool()}`,
    )
    const app = manifestMcpApp(p.extract(), configFor(p.dir))
    expect("tools" in app && app.tools?.map((tool) => tool.name)).toEqual(["summarise_week"])
    expect("models" in app && app.models[0]?.upsert_key).toBe("external_id")

    const bare = manifestMcpApp(project(TASK).extract(), configFor(p.dir))
    expect("tools" in bare).toBe(false)
    expect("models" in bare && bare.models[0] && "upsert_key" in bare.models[0]).toBe(false)
  })
})

describe("functions/_supatype/mcp-tools.ts", () => {
  const ast = (): ReturnType<typeof extractSchemaAstFromTypes> =>
    project(`${fnTool(`  input: { since?: string; tags: string[] }`)}\n${sqlTool(`  sql: "select 1"`)}`).extract()

  it("declares an input type per function tool, and none for a SQL tool", () => {
    const source = mcpToolsModuleSource(ast())
    expect(source).toContain("export interface SummariseWeekInput { since?: string; tags: string[] }")
    expect(source).not.toContain("EntityImpactInput")
    expect(source).toContain("export interface McpToolCaller { id: string; email: string | null; clientId: string; scopes: string[]; tool: string }")
    expect(source).toContain("export type McpToolHandler<I>")
    expect(source).toContain("export function mcpTool<I>(")
    expect(source).toContain("/auth/v1/user")
    expect(source).toContain("X-Supatype-Mcp-Tool")
    expect(source).not.toContain("X-Supatype-Mcp-Caller")
    expect(source).not.toContain("JWT_SECRET")
  })

  it("writes the module beside the functions, only when it changed, and removes it when no function tool is left", () => {
    const p = project(fnTool())
    const dir = join(p.dir, "functions")
    const written = writeMcpToolsModule(p.dir, dir, p.extract())
    expect(written).toBe(join("functions", "_supatype", "mcp-tools.ts"))
    expect(readFileSync(join(dir, "_supatype", "mcp-tools.ts"), "utf8")).toContain("SummariseWeekInput")
    expect(writeMcpToolsModule(p.dir, dir, p.extract())).toBeNull()
    expect(writeMcpToolsModule(p.dir, dir, project(TASK).extract())).toBeNull()
    expect(() => readFileSync(join(dir, "_supatype", "mcp-tools.ts"), "utf8")).toThrow()
  })
})
