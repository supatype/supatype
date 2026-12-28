import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { afterEach, describe, expect, it } from "vitest"
import { isArrayOf, isBoolean, isJsonObject, isNumber, isShape, isString, optional } from "@supatype/shared"
import { createMcpServer, keepStdoutForProtocol } from "../src/mcp/server.js"
import { expectShape } from "./support/json.js"
import { fixtureProject } from "./support/mcp-fixture.js"

const isContent = isArrayOf(isShape({ type: isString, text: optional(isString) }))
const isDocResults = isShape({ results: isArrayOf(isShape({ title: isString, excerpt: isString })) })
const isPreview = isShape({ enabled: isBoolean, toolCount: isNumber, tools: isArrayOf(isShape({ name: isString, inputSchema: isJsonObject })) })
const isSchema = isShape({ models: isArrayOf(isShape({ name: isString, access: isJsonObject })) })

/** A client linked to the server over memory, for the project in `cwd`. */
async function connect(cwd: string): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  const server = createMcpServer(cwd)
  const client = new Client({ name: "test", version: "0.0.0" })
  await Promise.all([server.connect(serverSide), client.connect(clientSide)])
  return client
}

let open: Client | undefined

afterEach(async () => {
  await open?.close()
  open = undefined
})

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
  return expectShape(result["content"], isContent)
    .map((part) => part.text ?? "")
    .join("")
}

describe("supatype mcp over the protocol", () => {
  it("lists the tools, with push marked destructive", async () => {
    open = await connect(fixtureProject())
    const { tools } = await open.listTools()
    expect(tools.map((t) => t.name).sort()).toEqual(["diff", "generate_types", "get_schema", "logs", "preview_app_mcp", "push", "search_docs", "status"])
    const readOnly = tools.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name)
    expect(readOnly).not.toContain("generate_types")
    expect(readOnly).not.toContain("push")
    expect(readOnly).toContain("get_schema")
    expect(readOnly).toContain("preview_app_mcp")
  })

  it("gives every tool a title, the same at the top level and in the annotations", async () => {
    open = await connect(fixtureProject())
    const { tools } = await open.listTools()
    expect(tools.length).toBeGreaterThan(0)
    for (const t of tools) {
      expect(t.title, t.name).toBeTruthy()
      expect(t.annotations?.title, t.name).toBe(t.title)
    }
    expect(tools.find((t) => t.name === "push")?.title).toBe("Push the schema")
  })

  it("answers search_docs with titled excerpts", async () => {
    open = await connect(fixtureProject())
    const result = await open.callTool({ name: "search_docs", arguments: { query: "row level security" } })
    expect(result["isError"]).toBeFalsy()
    const { results } = expectShape(result["structuredContent"], isDocResults)
    expect(results.length).toBeGreaterThan(0)
    expect(results.length).toBeLessThanOrEqual(5)
    expect(results[0]?.title).toBeTruthy()
  })

  it("answers get_schema from the fixture project", async () => {
    open = await connect(fixtureProject())
    const result = await open.callTool({ name: "get_schema", arguments: {} })
    expect(result["isError"]).toBeFalsy()
    const schema = expectShape(result["structuredContent"], isSchema)
    expect(schema.models.map((m) => m.name)).toEqual(["Post"])
    expect(schema.models[0]?.access["update"]).toEqual({ type: "owner", field: "authorId" })
    expect(JSON.parse(textOf(result))).toEqual(schema)
  })

  it("lists the declared topics and queues in get_schema", async () => {
    const schema = `import type { Model, Queue, Topic, UUID } from "@supatype/types"
export type Note = Model<{ id: UUID }>
export type NoteEvents = Topic<"note-events", { event: { noteId: UUID } }>
export type SendMail = Queue<"send-mail", { message: { noteId: UUID } }>
`
    open = await connect(fixtureProject({ schema }))
    const result = await open.callTool({ name: "get_schema", arguments: {} })
    expect(result["isError"]).toBeFalsy()
    expect(result["structuredContent"]).toMatchObject({ topics: ["note-events"], queues: ["send-mail"] })
  })

  it("answers preview_app_mcp with the tools the app MCP would serve for the schema", async () => {
    const schema = `import type { LoggedIn, Model, UUID } from "@supatype/types"
export type Note = Model<{ id: UUID; body: string }, { access: { read: LoggedIn }; mcp: { description: "A note"; expose: ["read"] } }>
`
    open = await connect(fixtureProject({ schema }))
    const result = await open.callTool({ name: "preview_app_mcp", arguments: {} })
    expect(result["isError"]).toBeFalsy()
    const preview = expectShape(result["structuredContent"], isPreview)
    expect(preview.tools.map((tool) => tool.name)).toEqual(["whoami", "note_list", "note_get"])
    expect(preview.toolCount).toBe(3)
    expect(preview.enabled).toBe(false)
  })

  it("returns a failing tool's real message as an error result and keeps serving", async () => {
    open = await connect(fixtureProject())
    const failed = await open.callTool({ name: "logs", arguments: {} })
    expect(failed["isError"]).toBe(true)
    expect(textOf(failed)).toContain("No generated compose file here.")
    const after = await open.callTool({ name: "search_docs", arguments: { query: "storage" } })
    expect(after["isError"]).toBeFalsy()
  })

  it("rejects a log window that is not a duration", async () => {
    open = await connect(fixtureProject())
    const result = await open.callTool({ name: "logs", arguments: { since: "5m; rm -rf /" } })
    expect(result["isError"]).toBe(true)
  })
})

describe("keepStdoutForProtocol", () => {
  it("sends console.log to stderr and restores it", () => {
    const original = console.log
    const originalError = console.error
    const errors: unknown[][] = []
    console.error = (...args: unknown[]) => void errors.push(args)
    const restore = keepStdoutForProtocol()
    try {
      console.log("not on stdout")
    } finally {
      restore()
      console.error = originalError
    }
    expect(errors).toEqual([["not on stdout"]])
    expect(console.log).toBe(original)
  })
})
