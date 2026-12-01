import { describe, expect, it } from "vitest"
import type { ToolInputSchema } from "@supatype/shared/mcp-app-tools"
import { schemaRows } from "../src/lib/tool-schema-rows.js"

const schema: ToolInputSchema = {
  type: "object",
  properties: {
    limit: { type: "integer", minimum: 1, maximum: 100 },
    status: { type: "string", enum: ["open", "done"], description: "open or done" },
    filter: { type: "object", properties: { title: { type: "string", description: "The title." } } },
    records: { type: "array", items: { type: "object", properties: { id: { type: "string" } } } },
    nextCursor: { type: ["string", "null"] },
    state: { type: ["string", "null"], enum: ["open", null] },
  },
  required: ["status"],
  additionalProperties: false,
}

describe("a tool schema as table rows", () => {
  const rows = schemaRows(schema)
  const row = (path: string) => rows.find((r) => r.path === path)

  it("states a type with its enum values, and a type that can be null", () => {
    expect(row("status")?.type).toBe("string: open, done")
    expect(row("nextCursor")?.type).toBe("string or null")
    expect(row("state")?.type).toBe("string or null: open, null")
  })

  it("marks only what the schema requires", () => {
    expect(row("status")?.required).toBe(true)
    expect(row("limit")?.required).toBe(false)
  })

  it("writes bounds beside the description", () => {
    expect(row("limit")?.description).toBe("min 1, max 100")
    expect(row("status")?.description).toBe("open or done")
  })

  it("unfolds an object under its parent, and an array's items with brackets", () => {
    expect(row("filter.title")?.description).toBe("The title.")
    expect(row("records[].id")).toBeDefined()
  })

  it("keeps the schema's order", () => {
    expect(rows.map((r) => r.path).slice(0, 4)).toEqual(["limit", "status", "filter", "filter.title"])
  })
})
