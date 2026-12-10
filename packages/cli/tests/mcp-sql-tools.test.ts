import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { assertSupported, probeCapabilities, schemaFeatureNeeds, serverAnswerCapabilities, type Capabilities } from "../src/engine-ownership-gate.js"
import { extractSchemaAstFromTypes } from "@supatype/schema-extract/type-extractor"

// SQL tools (spec sections 4.3 and 16): the CLI side. The CLI reads the SQL, checks what it can
// without a database, and hands the tool to the engine in the schema AST as top-level `mcp_tools`.
// Each case is numbered as in section 16.

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function project(body: string, files: Record<string, string> = {}): () => ReturnType<typeof extractSchemaAstFromTypes> {
  const dir = mkdtempSync(join(tmpdir(), "supatype-sql-tools-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  const model = `export type Note = Model<{ id: UUID; body: string }, { access: { read: LoggedIn } }>`
  writeFileSync(schemaPath, `import type { LoggedIn, McpTool, Model, UUID } from "@supatype/types"\n${model}\n${body}\n`, "utf8")
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content, "utf8")
  }
  return () => extractSchemaAstFromTypes(schemaPath, dir)
}

/** An exported SQL tool; `members` replace or add to its defaults. */
function tool(members: Record<string, string> = {}, alias = "Impact"): string {
  const all: Record<string, string> = {
    name: `"entity_impact"`,
    description: `"Which tasks depend on an entity"`,
    input: `{ entity_id: string }`,
    access: `LoggedIn`,
    readOnly: `true`,
    ...members,
  }
  const lines = Object.entries(all).filter(([, value]) => value !== "").map(([key, value]) => `  ${key}: ${value}`)
  return `export type ${alias} = McpTool<{\n${lines.join("\n")}\n}>`
}

const SQL = `"select t.id from public.task t where t.entity_id = entity_impact.entity_id"`
const message = (run: () => unknown): string => {
  try {
    run()
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
  return ""
}

describe("what the engine is handed", () => {
  it("lists each SQL tool in mcp_tools with its arguments in input order and its SQL", () => {
    const ast = project(tool({ input: `{ entity_id: string; limit?: number }`, sql: SQL }))()
    expect(ast?.mcp_tools).toEqual([
      {
        name: "entity_impact",
        args: [
          { name: "entity_id", type: "text" },
          { name: "limit", type: "numeric" },
        ],
        sql: "select t.id from public.task t where t.entity_id = entity_impact.entity_id",
      },
    ])
    expect(ast?.mcpTools?.[0]?.backing).toEqual({
      kind: "sql",
      function: "supatype_mcp.entity_impact",
      args: [
        { name: "entity_id", type: "text" },
        { name: "limit", type: "numeric" },
      ],
    })
  })

  it("never puts the SQL in the manifest entry", () => {
    const ast = project(tool({ sql: SQL }))()
    expect(JSON.stringify(ast?.mcpTools)).not.toContain("select t.id")
  })

  it("sends nothing for a schema with only function tools", () => {
    const ast = project(tool({ sql: "", function: `"impact"` }))()
    expect(ast?.mcp_tools).toBeUndefined()
    expect(ast?.mcpTools).toHaveLength(1)
  })

  it("reads a template-literal SQL body spread over lines", () => {
    const body = "`\n    select 1\n      from public.task\n  `"
    expect(project(tool({ sql: body }))()?.mcp_tools?.[0]?.sql).toBe("\n    select 1\n      from public.task\n  ")
  })

  it("reads sqlFile from the project root", () => {
    const ast = project(tool({ sqlFile: `"sql/impact.sql"` }), { "sql/impact.sql": "select 1 from public.task;\n" })()
    expect(ast?.mcp_tools?.[0]?.sql).toBe("select 1 from public.task;\n")
  })
})

describe("2.6 a renamed tool", () => {
  it("names the new function in the manifest and sends only the new tool to the engine", () => {
    const before = project(tool({ sql: SQL }))()
    const after = project(tool({ name: `"entity_blast_radius"`, sql: SQL }))()
    expect(before?.mcpTools?.[0]?.backing).toMatchObject({ function: "supatype_mcp.entity_impact" })
    expect(after?.mcpTools?.[0]?.backing).toMatchObject({ function: "supatype_mcp.entity_blast_radius" })
    expect(after?.mcp_tools?.map((sent) => sent.name)).toEqual(["entity_blast_radius"])
  })
})

describe("5.1 an engine that predates SQL tools", () => {
  const caps = (...features: string[]): Capabilities => ({ features: new Set(features), source: "engine" })

  it("needs mcp_sql_tools, and nothing else from a schema without one", () => {
    const needs = schemaFeatureNeeds(project(tool({ sql: SQL }))())
    expect(needs.map((need) => need.feature)).toEqual(["mcp_sql_tools"])
    expect(schemaFeatureNeeds(project(tool({ sql: "", function: `"impact"` }))())).toEqual([])
  })

  it("is refused before any change, naming the version and saying to update", () => {
    const needs = schemaFeatureNeeds(project(tool({ sql: SQL }))())
    expect(message(() => assertSupported(caps("overwrite_drift"), needs))).toBe(
      "SQL tools need schema engine 0.13.0 or later. Run supatype update",
    )
    expect(() => assertSupported(caps("mcp_sql_tools"), needs)).not.toThrow()
  })
})

describe("7.4 input types", () => {
  it("defaults string, number, boolean, list and object to text, numeric, boolean and jsonb", () => {
    const ast = project(
      tool({ input: `{ a: string; b: number; c: boolean; d: string[]; e: { x: number }; f: "x" | "y" }`, sql: SQL }),
    )()
    expect(ast?.mcp_tools?.[0]?.args).toEqual([
      { name: "a", type: "text" },
      { name: "b", type: "numeric" },
      { name: "c", type: "boolean" },
      { name: "d", type: "jsonb" },
      { name: "e", type: "jsonb" },
      { name: "f", type: "text" },
    ])
  })

  it("takes the Postgres type from inputTypes, and states uuid, integer and date in the input schema", () => {
    const ast = project(
      tool({
        input: `{ id: string; n: number; day: string; at: string }`,
        inputTypes: `{ id: "uuid"; n: "integer"; day: "date"; at: "timestamptz" }`,
        sql: SQL,
      }),
    )()
    expect(ast?.mcp_tools?.[0]?.args.map((arg) => arg.type)).toEqual(["uuid", "integer", "date", "timestamptz"])
    expect(ast?.mcpTools?.[0]?.input.properties).toEqual({
      id: { type: "string", format: "uuid" },
      n: { type: "integer" },
      day: { type: "string", format: "date" },
      at: { type: "string", format: "date-time" },
    })
  })

  it("refuses a type a SQL tool does not take", () => {
    expect(message(project(tool({ inputTypes: `{ entity_id: "money" }`, sql: SQL })))).toBe(
      `McpTool "entity_impact": inputTypes.entity_id "money" is not a type a SQL tool takes`,
    )
  })
})

describe("8.1 a placeholder in the SQL", () => {
  it("is refused with the way out, whether a template type or a string holds it", () => {
    const expected = `McpTool "entity_impact": the SQL contains \${, which TypeScript reads as a placeholder. Move it to a sqlFile`
    expect(message(project(tool({ sql: "`select '${x}'`" })))).toBe(expected)
    expect(message(project(tool({ sql: `"select '\${x}'"` })))).toBe(expected)
  })

  it("is allowed in a sqlFile, which TypeScript never reads", () => {
    const run = project(tool({ sqlFile: `"q.sql"` }), { "q.sql": "select '${x}'" })
    expect(message(run)).toBe("")
  })
})

describe("8.2 sqlFile", () => {
  it("is refused when it is missing", () => {
    expect(message(project(tool({ sqlFile: `"sql/gone.sql"` })))).toBe(`McpTool "entity_impact": no file sql/gone.sql`)
  })

  it("is refused when it leaves the project", () => {
    expect(message(project(tool({ sqlFile: `"../outside.sql"` }), {}))).toBe(`McpTool "entity_impact": sqlFile must be inside the project`)
  })
})

describe("8.3 which backing", () => {
  it("is refused with both sql and sqlFile", () => {
    const run = project(tool({ sql: SQL, sqlFile: `"q.sql"` }), { "q.sql": "select 1" })
    expect(message(run)).toBe(`McpTool "entity_impact": give one of function, sql or sqlFile`)
  })

  it("is refused with none", () => {
    expect(message(project(tool()))).toBe(`McpTool "entity_impact": give one of function, sql or sqlFile`)
  })

  it("is refused with function and sql", () => {
    expect(message(project(tool({ sql: SQL, function: `"impact"` })))).toBe(`McpTool "entity_impact": give one of function, sql or sqlFile`)
  })
})

describe("8.4 one SELECT", () => {
  const refused = `McpTool "entity_impact": the SQL must be one SELECT. Writes belong in a function tool`

  it.each([
    ["two statements", `"select 1; select 2"`],
    ["a select then a delete", `"select 1; delete from public.task"`],
    ["an insert", `"insert into public.task (title) values ('x')"`],
    ["a data-modifying CTE", `"with x as (delete from public.task returning *) select * from x"`],
    ["an update", `"update public.task set title = 'x'"`],
    ["nothing", `"   "`],
  ])("refuses %s", (_label, sql) => {
    expect(message(project(tool({ sql })))).toBe(refused)
  })

  it.each([
    ["a trailing semicolon", `"select 1;"`],
    ["a WITH select", `"with a as (select 1 as n) select n from a"`],
    ["a semicolon inside a string", `"select ';' as semi"`],
    ["a comment holding a semicolon and a keyword", `"select 1 -- delete; later"`],
    ["a column named like a keyword", `"select updated_at, deleted_at from public.task"`],
    ["an uppercase SELECT", `"SELECT 1"`],
  ])("allows %s", (_label, sql) => {
    expect(message(project(tool({ sql })))).toBe("")
  })
})

describe("8.7 a SQL tool that writes", () => {
  it("is refused, saying to use a function tool", () => {
    expect(message(project(tool({ readOnly: "false", sql: SQL })))).toBe(
      `McpTool "entity_impact": a SQL tool is read-only. Back a writing tool with a function in functions/, whose writes run the model's hooks`,
    )
  })
})

describe("4.3 a view that runs as its owner", () => {
  it("is shown by diff and push as the engine words it, naming the tool and the view", async () => {
    const { printDiffWarnings } = await import("../src/diff-output.js")
    const warning = `McpTool "entity_impact": public.task_view runs as its owner, so row rules do not apply to what the tool reads through it`
    const lines: string[] = []
    const log = vi.spyOn(console, "log").mockImplementation((text: unknown) => void lines.push(String(text)))
    try {
      printDiffWarnings({ warnings: [warning] })
    } finally {
      log.mockRestore()
    }
    expect(lines.join("\n")).toContain(warning)
  })
})

describe("5.1 how the capability is read", () => {
  const needs = (): ReturnType<typeof schemaFeatureNeeds> => schemaFeatureNeeds(project(tool({ sql: SQL }))())
  const probeAnswering = (features: string[]) => (args: readonly string[]) =>
    args[0] === "capabilities"
      ? { status: 0, stdout: JSON.stringify({ version: "0.13.0", features }) }
      : { status: 1, stdout: "" }

  it("takes mcp_sql_tools from `supatype-engine capabilities`", () => {
    expect(() => assertSupported(probeCapabilities(probeAnswering(["overwrite_drift", "mcp_sql_tools"])), needs())).not.toThrow()
    expect(message(() => assertSupported(probeCapabilities(probeAnswering(["overwrite_drift"])), needs()))).toBe(
      "SQL tools need schema engine 0.13.0 or later. Run supatype update",
    )
  })

  it("takes it from a server's GET /capabilities answer, and tells a server's owner to update the server", () => {
    expect(() => assertSupported(serverAnswerCapabilities({ features: ["mcp_sql_tools"] }), needs())).not.toThrow()
    expect(message(() => assertSupported(serverAnswerCapabilities({ features: [] }), needs()))).toContain("Update the server")
  })

  it("treats an engine from before `capabilities` as lacking it", () => {
    const legacy = (args: readonly string[]) => (args[0] === "--version" ? { status: 0, stdout: "supatype-engine 0.12.0" } : { status: 2, stdout: "" })
    expect(message(() => assertSupported(probeCapabilities(legacy), needs()))).toContain("SQL tools need schema engine 0.13.0")
  })
})
