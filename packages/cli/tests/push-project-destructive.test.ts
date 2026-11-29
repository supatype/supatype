import { describe, expect, it, vi } from "vitest"
import type { DiffResult } from "../src/engine-client.js"
import { pushProject, type PushDeps } from "../src/push-project.js"
import { projectConfig } from "./support/project-config.js"
import { emptyAst } from "./support/schema-ast.js"

type Project = Awaited<ReturnType<PushDeps["diff"]>>

const LOCAL = { mode: "local", environment: "local" } as const

const dangerOnly: DiffResult = {
  operations: [{ type: "alter_column", risk: "danger", warning: "narrows a column" }],
}

const reconcileOnly: DiffResult = {
  operations: [],
  reconcile: [{ action: "conflict", key: { kind: "policy", schema: "public", parent: "posts", name: "p" } }],
}

function project(diff: DiffResult): Project {
  return { diff, target: LOCAL, cwd: "/p", config: projectConfig(), ast: emptyAst() }
}

describe("push: what counts as destructive", () => {
  it.each([
    ["a danger-only plan", dangerOnly],
    ["a reconcile-only plan", reconcileOnly],
  ])("refuses %s without confirmDestructive", async (_name, diff) => {
    const apply = vi.fn<PushDeps["apply"]>(async () => ({ stepFailed: false }))
    const outcome = await pushProject("/p", {}, { diff: async () => project(diff), apply })
    expect(apply).not.toHaveBeenCalled()
    expect(outcome.status).toBe("refused")
    expect(outcome.destructive).toBe(true)
  })
})
