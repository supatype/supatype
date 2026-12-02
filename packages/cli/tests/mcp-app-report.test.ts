import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import type { ManifestMcpApp, ManifestMcpField, ManifestMcpModel, ManifestMcpTool } from "@supatype/shared"
import { appMcpPushReport, formatExposureChanges, readPushedMcpApp } from "../src/mcp-app-report.js"

const field = (name: string): ManifestMcpField => ({
  name,
  type: "text",
  readable: true,
  writable: true,
  required: false,
  enum: null,
  description: null,
})

const model = (name: string, operations: ManifestMcpModel["operations"], fields: string[] = ["id", "title"]): ManifestMcpModel => ({
  model: name,
  schema: "public",
  table: name.toLowerCase(),
  description: `A ${name}`,
  tool_prefix: name.toLowerCase(),
  operations,
  key: ["id"],
  fields: fields.map(field),
  confirm_delete: true,
  versions: false,
})

const app = (...models: ManifestMcpModel[]): ManifestMcpApp => ({
  enabled: true,
  dynamic_registration: true,
  disabled_operations: {},
  models,
})

describe("the push line", () => {
  it("says off when the app MCP is off", () => {
    expect(appMcpPushReport({}, "https://acme.supatype.io")).toEqual({ line: "App MCP: off", warnings: [] })
  })

  it("says where it is on, with the models and tools it serves", () => {
    // Three tools for Task (list, get, create), two for Note (list, get), and whoami.
    const report = appMcpPushReport(app(model("Task", ["read", "create"]), model("Note", ["read"])), "https://acme.supatype.io/")
    expect(report.line).toBe("App MCP: on at https://acme.supatype.io/mcp/v1, 2 models, 6 tools")
    expect(report.warnings).toEqual([])
  })

  it("counts one model and one tool without a plural", () => {
    expect(appMcpPushReport(app(model("Task", ["update"])), "https://a.io").line).toBe("App MCP: on at https://a.io/mcp/v1, 1 model, 2 tools")
  })

  it("leaves the address out when the push cannot say it", () => {
    expect(appMcpPushReport(app(model("Task", ["read"])), undefined).line).toBe("App MCP: on, 1 model, 3 tools")
  })

  it("warns when it is on and no model carries mcp", () => {
    const report = appMcpPushReport(app(), "https://a.io")
    expect(report.line).toBe("App MCP: on at https://a.io/mcp/v1, 0 models, 1 tool")
    expect(report.warnings).toEqual(["mcp.app.enabled is true but no model has an `mcp` block, so the app MCP answers with no tools."])
  })

  it("warns above 40 tools, and not at 40", () => {
    // publish is served only for a versioned model, as the server does.
    const five = (name: string): ManifestMcpModel => ({ ...model(name, ["read", "create", "update", "delete", "publish"]), versions: true })
    // whoami plus 6 tools each: 6 models is 37, 7 is 43.
    const models = ["A", "B", "C", "D", "E", "F", "G"].map(five)
    expect(appMcpPushReport(app(...models.slice(0, 6)), "https://a.io").warnings).toEqual([])
    const over = appMcpPushReport(app(...models), "https://a.io")
    expect(over.line).toContain("7 models, 43 tools")
    expect(over.warnings).toEqual([
      "The app MCP exposes 43 tools, over 40. Agents pick the right tool less often as the list grows: expose fewer models or operations.",
    ])
    // 37 plus read and delete (3 tools) is exactly 40.
    const exactly = [...models.slice(0, 6), model("H", ["read", "delete"])]
    expect(appMcpPushReport(app(...exactly), "https://a.io").warnings).toEqual([])
  })
})

describe("exposure changes", () => {
  it("says nothing when nothing changed, or when it was and stays off", () => {
    expect(formatExposureChanges(app(model("Task", ["read"])), app(model("Task", ["read"])))).toEqual([])
    expect(formatExposureChanges({}, {})).toEqual([])
    expect(formatExposureChanges(undefined, {})).toEqual([])
  })

  it("lists a model exposed for the first time, and warns on each write or delete it gets", () => {
    const lines = formatExposureChanges({}, app(model("Task", ["read", "create", "delete"])))
    expect(lines).toEqual([
      "App MCP exposure:",
      "  App MCP switched on",
      "  + Task: read, create, delete",
      "",
      "Warning: Task newly exposes create over the app MCP, so agents of every signed-in user can create these records under the access rules.",
      "Warning: Task newly exposes delete over the app MCP, so agents of every signed-in user can delete these records under the access rules.",
    ])
  })

  it("lists operations added and removed on a model, and warns only for a new write", () => {
    const lines = formatExposureChanges(app(model("Task", ["read", "update"])), app(model("Task", ["read", "delete"])))
    expect(lines).toEqual([
      "App MCP exposure:",
      "  ~ Task: +delete, -update",
      "",
      "Warning: Task newly exposes delete over the app MCP, so agents of every signed-in user can delete these records under the access rules.",
    ])
  })

  it("does not warn for a newly exposed read", () => {
    const lines = formatExposureChanges(app(model("Task", ["update"])), app(model("Task", ["update", "read"])))
    expect(lines).toEqual(["App MCP exposure:", "  ~ Task: +read"])
  })

  it("lists fields newly exposed or hidden", () => {
    const lines = formatExposureChanges(app(model("Task", ["read"], ["id", "title"])), app(model("Task", ["read"], ["id", "notes"])))
    expect(lines).toEqual(["App MCP exposure:", "  ~ Task fields: +notes, -title"])
  })

  it("lists a model no longer exposed, and the app MCP going off", () => {
    expect(formatExposureChanges(app(model("Task", ["read"])), app())).toEqual(["App MCP exposure:", "  - Task: no longer exposed"])
    expect(formatExposureChanges(app(model("Task", ["read"])), {})).toEqual([
      "App MCP exposure:",
      "  App MCP switched off",
      "  - Task: no longer exposed",
    ])
  })

  it("warns for every write when the pushed state is unknown", () => {
    const lines = formatExposureChanges(undefined, app(model("Task", ["update"])))
    expect(lines.filter((line) => line.startsWith("Warning:"))).toHaveLength(1)
  })
})

describe("readPushedMcpApp", () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })
  const project = (manifest?: string): string => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-mcp-report-"))
    dirs.push(dir)
    mkdirSync(join(dir, ".supatype"))
    if (manifest !== undefined) writeFileSync(join(dir, ".supatype", "manifest.json"), manifest, "utf8")
    return dir
  }

  it("reads the entry the last push wrote", () => {
    const written = app(model("Task", ["read"]))
    expect(readPushedMcpApp(project(JSON.stringify({ mcp_app: written })))).toEqual(written)
  })

  it("is empty for a manifest with no entry, and unknown without a manifest or with one it cannot read", () => {
    expect(readPushedMcpApp(project("{}"))).toEqual({})
    expect(readPushedMcpApp(project())).toBeUndefined()
    expect(readPushedMcpApp(project("not json"))).toBeUndefined()
    expect(readPushedMcpApp(project(JSON.stringify({ mcp_app: { enabled: true } })))).toBeUndefined()
  })
})

describe("the push line with custom limits", () => {
  it("mentions only the limits that are set", () => {
    const withLimits: ManifestMcpApp = { ...app(model("Task", ["read"])), limits: { per_user_in_flight: 1, per_project_in_flight: 20 } }
    expect(appMcpPushReport(withLimits, "https://acme.supatype.io").line).toBe(
      "App MCP: on at https://acme.supatype.io/mcp/v1, 1 model, 3 tools, custom limits: 1 per user in flight, 20 per project in flight",
    )
    const perMinute: ManifestMcpApp = { ...app(model("Task", ["read"])), limits: { per_user_per_minute: 90 } }
    expect(appMcpPushReport(perMinute, undefined).line).toContain("custom limits: 90 per user a minute")
  })

  it("says nothing of limits when none are set, or the object is empty", () => {
    expect(appMcpPushReport(app(model("Task", ["read"])), undefined).line).not.toContain("limits")
    expect(appMcpPushReport({ ...app(model("Task", ["read"])), limits: {} }, undefined).line).not.toContain("limits")
  })
})

describe("custom tools in the report", () => {
  const tool = (name: string, extra: Partial<ManifestMcpTool> = {}): ManifestMcpTool => ({
    name,
    description: `The ${name} tool`,
    backing: { kind: "function", function: name },
    input: { type: "object", properties: {}, required: [], additionalProperties: false },
    access: { kind: "logged_in" },
    read_only: true,
    destructive: false,
    confirm: false,
    max_output_bytes: 131072,
    ...extra,
  })
  const withTools = (tools: ManifestMcpTool[], ...models: ManifestMcpModel[]): ManifestMcpApp => ({ ...app(...models), tools })

  it("counts custom tools and a bulk tool in the push line", () => {
    const task = model("Task", ["read", "create", "update"])
    const plain = appMcpPushReport(app(task), undefined).line
    expect(plain).toBe("App MCP: on, 1 model, 5 tools")
    expect(appMcpPushReport(withTools([tool("a"), tool("b")], task), undefined).line).toBe("App MCP: on, 1 model, 7 tools")
    expect(appMcpPushReport(app({ ...task, upsert_key: "id" }), undefined).line).toBe("App MCP: on, 1 model, 6 tools")
  })

  it("warns above 40 tools when custom tools push it over", () => {
    const tools = Array.from({ length: 40 }, (_, i) => tool(`t${i}`))
    expect(appMcpPushReport(withTools(tools, model("Task", ["read"])), undefined).warnings.join(" ")).toContain("43 tools")
  })

  it("lists added and removed tools, and warns for a new writing or destructive one only", () => {
    const writing = tool("close_sprint", { read_only: false, destructive: true, confirm: true })
    const lines = formatExposureChanges(withTools([tool("old_tool")]), withTools([tool("new_read"), writing]))
    expect(lines).toContain("  + tool new_read: read-only")
    expect(lines).toContain("  + tool close_sprint: writing, destructive")
    expect(lines).toContain("  - tool old_tool: no longer exposed")
    const warnings = lines.filter((line) => line.startsWith("Warning:"))
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("close_sprint newly writes over the app MCP and is destructive")
  })

  it("warns when a read-only tool starts to write, and not when it stays as it was", () => {
    const before = withTools([tool("sync")])
    const lines = formatExposureChanges(before, withTools([tool("sync", { read_only: false })]))
    expect(lines).toContain("  ~ tool sync: read-only to writing")
    expect(lines.some((line) => line.includes("sync newly writes"))).toBe(true)
    expect(formatExposureChanges(before, withTools([tool("sync")]))).toEqual([])
  })

  it("lists a model gaining or losing its bulk tool", () => {
    const task = model("Task", ["read", "create", "update"])
    expect(formatExposureChanges(app(task), app({ ...task, upsert_key: "id" }))).toContain("  ~ Task: +bulk")
    expect(formatExposureChanges(app({ ...task, upsert_key: "id" }), app(task))).toContain("  ~ Task: -bulk")
  })
})
