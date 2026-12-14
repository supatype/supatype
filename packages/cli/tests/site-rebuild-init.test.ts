import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { parse } from "yaml"
import { initGithubWorkflow, WORKFLOW_PATH } from "../src/site-rebuild-init.js"
import { tempProject } from "./support/command-run.js"

// The workflow a rebuild request starts. Two edits a minute apart need one deploy of the later
// content, so a newer run cancels an older one in the same concurrency group.

let project: { dir: string; remove: () => void }
beforeEach(() => {
  project = tempProject("site-rebuild-init")
})
afterEach(() => project.remove())

function workflow(): Record<string, unknown> {
  const parsed: unknown = parse(readFileSync(join(project.dir, WORKFLOW_PATH), "utf8"))
  if (typeof parsed !== "object" || parsed === null) throw new Error("workflow did not parse to an object")
  return Object.fromEntries(Object.entries(parsed))
}

describe("init github", () => {
  it("writes a workflow that parses and cancels a run a newer one replaces", () => {
    expect(initGithubWorkflow(project.dir, {})).toEqual({ written: WORKFLOW_PATH })
    const doc = workflow()
    expect(doc["concurrency"]).toEqual({ group: "supatype-content", "cancel-in-progress": true })
    expect(doc["on"]).toEqual({ repository_dispatch: { types: ["supatype-content"] }, workflow_dispatch: null })
  })

  it("listens for the event the config dispatches", () => {
    initGithubWorkflow(project.dir, { event: "site-content" })
    expect(workflow()["on"]).toMatchObject({ repository_dispatch: { types: ["site-content"] } })
  })

  it("passes the rebuild id to the deploy as SUPATYPE_REBUILD_ID", () => {
    initGithubWorkflow(project.dir, {})
    const text = readFileSync(join(project.dir, WORKFLOW_PATH), "utf8")
    expect(text).toContain("SUPATYPE_REBUILD_ID: ${{ github.event.client_payload.rebuildId }}")
    expect(text).toContain("npx supatype deploy --app-only")
  })

  it("installs the way the project's lockfile says", () => {
    writeFileSync(join(project.dir, "pnpm-lock.yaml"), "")
    initGithubWorkflow(project.dir, {})
    const text = readFileSync(join(project.dir, WORKFLOW_PATH), "utf8")
    expect(text).toContain("pnpm/action-setup@v4")
    expect(text).toContain("pnpm install --frozen-lockfile")
  })

  it("keeps a file the person already has unless forced", () => {
    mkdirSync(join(project.dir, ".github", "workflows"), { recursive: true })
    writeFileSync(join(project.dir, WORKFLOW_PATH), "mine: true\n")
    expect(initGithubWorkflow(project.dir, {})).toEqual({ refused: `${WORKFLOW_PATH} already exists. Run with --force to replace it.` })
    expect(readFileSync(join(project.dir, WORKFLOW_PATH), "utf8")).toBe("mine: true\n")
    expect(initGithubWorkflow(project.dir, { force: true })).toEqual({ written: WORKFLOW_PATH })
    expect(workflow()["concurrency"]).toBeDefined()
  })
})
