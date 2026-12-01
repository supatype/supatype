import { describe, expect, it } from "vitest"
import { appMcpTools } from "@supatype/shared/mcp-app-tools"
import { completeModel, type McpModelEntry } from "../src/lib/app-mcp-model.js"

// What GET /admin/v1/config/mcp leaves out is read as the app MCP server reads it
// (supatype-auth internal/proxy/manifest_appmcp.go and internal/mcp/appmcp/manifest.go): an absent
// key is no key, an absent tool_prefix is the table, an absent schema is public.

const entry = (over: Partial<McpModelEntry> = {}): McpModelEntry => ({
  model: "Task",
  table: "tasks",
  operations: ["read", "update"],
  fields: [{ name: "id", type: "uuid", readable: true, writable: false, required: false, enum: null, description: null }],
  versions: false,
  ...over,
})

describe("completing a model entry the way the server reads it", () => {
  it("reads an absent key as no key, not as id", () => {
    expect(completeModel(entry()).key).toEqual([])
  })

  it("keeps a key the server sent", () => {
    expect(completeModel(entry({ key: ["org", "slug"] })).key).toEqual(["org", "slug"])
  })

  it("starts tool names with the table when the entry has no prefix or an empty one", () => {
    expect(completeModel(entry()).tool_prefix).toBe("tasks")
    expect(completeModel(entry({ tool_prefix: "" })).tool_prefix).toBe("tasks")
    expect(completeModel(entry({ tool_prefix: "todo" })).tool_prefix).toBe("todo")
  })

  it("defaults the schema to public, the description to empty and the delete confirmation to on", () => {
    const model = completeModel(entry())
    expect(model.schema).toBe("public")
    expect(model.description).toBe("")
    expect(model.confirm_delete).toBe(true)
  })

  it("derives update tools that address no record for a model with no key", () => {
    const update = appMcpTools({ models: [completeModel(entry())] }).find((tool) => tool.name === "tasks_update")
    expect(update?.inputSchema.required).toBeUndefined()
    expect(Object.keys(update?.inputSchema.properties ?? {})).not.toContain("id")
  })
})
