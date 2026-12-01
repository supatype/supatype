import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { projectConfig } from "./support/project-config.js"

/**
 * A push to the project's own compose stack ends with the same app MCP line as every other push:
 * whether it is on, at which address, with how many models and tools, and any custom limits.
 */
vi.mock("../src/local-stack.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/local-stack.js")>()),
  composeStackUrl: () => "http://localhost:18493",
}))

const { reportDockerAppMcp } = await import("../src/commands/push.js")

const said: string[] = []
let cwd = ""

beforeEach(() => {
  said.length = 0
  cwd = mkdtempSync(join(tmpdir(), "supatype-push-docker-app-mcp-"))
  for (const stream of ["log", "warn", "error"] as const) {
    vi.spyOn(console, stream).mockImplementation((...args: unknown[]) => void said.push(args.join(" ")))
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

function writeManifest(mcpApp: unknown): void {
  mkdirSync(join(cwd, ".supatype"), { recursive: true })
  writeFileSync(join(cwd, ".supatype", "manifest.json"), JSON.stringify({ mcp_app: mcpApp }), "utf8")
}

const TASK = {
  model: "Task",
  schema: "public",
  table: "task",
  description: "A task",
  tool_prefix: "task",
  operations: ["read", "create"],
  key: ["id"],
  fields: [{ name: "id", type: "uuid", readable: true, writable: false, required: false, enum: null, description: null }],
  confirm_delete: true,
  versions: false,
}

describe("a push to the project's compose stack", () => {
  it("says the app MCP is on at the stack's address, with its limits", async () => {
    writeManifest({ enabled: true, dynamic_registration: true, disabled_operations: {}, models: [TASK], limits: { per_user_in_flight: 2, per_user_per_minute: 60 } })
    await reportDockerAppMcp(cwd, projectConfig({ mcp: { app: { enabled: true } } }))
    expect(said.join("\n")).toContain(
      "App MCP: on at http://localhost:18493/mcp/v1, 1 model, 4 tools, custom limits: 2 per user in flight, 60 per user a minute",
    )
  })

  it("says it is off when the pushed manifest turns it off", async () => {
    writeManifest({})
    await reportDockerAppMcp(cwd, projectConfig())
    expect(said.join("\n")).toContain("App MCP: off")
  })

  it("says nothing when no manifest was written", async () => {
    await reportDockerAppMcp(cwd, projectConfig())
    expect(said.join("\n")).not.toContain("App MCP")
  })
})
