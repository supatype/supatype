import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { writeAppliedAstArtifacts } from "../src/applied-ast-artifacts.js"
import { reloadHooksWorker } from "../src/hooks-worker-reload.js"
import type { ComposeWorkerTarget } from "../src/dev-functions-watch.js"
import { projectConfig } from "./support/project-config.js"

/**
 * FF-11: on a self-host or Docker stack brought up before the first push, the push wrote
 * hooks/_supatype/hooks.ts after the functions worker had started, so every hook failed to load
 * (`Module not found .../_supatype/hooks.ts`) and writes answered 503 until the worker was restarted
 * by hand. A push that writes that file now restarts the worker, as `dev` does on a save.
 */

const config = projectConfig({ project: { name: "acme" } })
const AST = {
  astVersion: 2,
  models: [
    {
      name: "Note",
      fields: {},
      options: {},
      annotations: { db: { tableName: "note" } },
      hooks: { beforeInsert: "check-title" },
    },
  ],
}

let cwd = ""
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "supatype-hooks-reload-"))
  mkdirSync(join(cwd, "hooks", "check-title"), { recursive: true })
  writeFileSync(join(cwd, "hooks", "check-title", "index.ts"), "export default () => new Response('ok')\n")
})
afterEach(() => rmSync(cwd, { recursive: true, force: true }))

describe("a push that writes the hooks module", () => {
  it("says so the first time, and not when the file is unchanged", () => {
    expect(writeAppliedAstArtifacts(cwd, config, AST, { rowCacheEnv: false }).workerModulesWritten).toBe(true)
    expect(writeAppliedAstArtifacts(cwd, config, AST, { rowCacheEnv: false }).workerModulesWritten).toBe(false)
  })
})

const TOOLS_AST = {
  astVersion: 2,
  models: [],
  mcpTools: [
    {
      name: "add_task",
      description: "Add a task",
      backing: { kind: "function", function: "add-task" },
      input: { type: "object", properties: {}, required: [], additionalProperties: false },
      access: { kind: "logged_in" },
      read_only: false,
      destructive: false,
      confirm: false,
      max_output_bytes: 131072,
    },
  ],
}

describe("a push that writes the MCP tools module", () => {
  // The worker loads functions/_supatype/mcp-tools.ts once, as it loads the hooks module, so a
  // function tool added by a push answered "Module not found" until the worker was restarted.
  it("asks for the worker to be reloaded the first time, and not when the file is unchanged", () => {
    // No hooks folder, so only the tools module can be what changed.
    rmSync(join(cwd, "hooks"), { recursive: true, force: true })
    expect(writeAppliedAstArtifacts(cwd, config, TOOLS_AST, { rowCacheEnv: false }).workerModulesWritten).toBe(true)
    expect(writeAppliedAstArtifacts(cwd, config, TOOLS_AST, { rowCacheEnv: false }).workerModulesWritten).toBe(false)
  })
})

const stack = { baseUrl: "http://127.0.0.1:18475", anonKey: "anon" }

describe("reloadHooksWorker", () => {
  it("restarts the stack's worker when the hooks module changed", async () => {
    const restarted: ComposeWorkerTarget[] = []
    await reloadHooksWorker(cwd, config, { workerModulesWritten: true }, stack, async (target) => void restarted.push(target))
    expect(restarted).toHaveLength(1)
    expect(restarted[0]?.cwd).toBe(cwd)
    expect(restarted[0]?.composePath).toContain("docker-compose.yml")
    expect(restarted[0]?.baseUrl).toBe(stack.baseUrl)
  })

  it("leaves it alone when nothing changed", async () => {
    const restarted: ComposeWorkerTarget[] = []
    await reloadHooksWorker(cwd, config, { workerModulesWritten: false }, stack, async (target) => void restarted.push(target))
    expect(restarted).toEqual([])
  })
})
