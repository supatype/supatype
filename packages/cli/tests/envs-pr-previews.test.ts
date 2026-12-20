import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { runCommand, tempProject } from "./support/command-run.js"

type Call = { path: string; method: string; body: unknown }
let calls: Call[] = []
let environments: Array<Record<string, unknown>> = []

vi.mock("../src/target-client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/target-client.js")>()
  return {
    ...actual,
    targetFetch: async (_base: string, _prefix: string, opts: { path: string; method?: string; body?: unknown }) => {
      calls.push({ path: opts.path, method: opts.method ?? "GET", body: opts.body })
      return opts.method === "POST" ? {} : environments
    },
  }
})

import { registerCloud } from "../src/commands/cloud.js"
import { PR_PREVIEWS_FROM_GITHUB, isPrPreviewEnvironment } from "../src/env-names.js"
import { loadProjectLink } from "../src/link.js"

/**
 * PR previews are named `pr-<n>` and only GitHub makes them. The CLI lists them, labelled, with their
 * expiry, accepts the name wherever an environment is read, and refuses to create one.
 */
let project: { dir: string; remove: () => void }

const target = (name: string) => ({ name, apiUrl: `https://${name}.example.test`, linkedAt: "2026-12-01T00:00:00Z" })

beforeEach(() => {
  project = tempProject("envs-pr")
  mkdirSync(join(project.dir, ".supatype"), { recursive: true })
  const link = {
    version: 1, kind: "cloud", projectRef: "acme", defaultEnvironment: "production", token: "pat", cloudApiUrl: "https://api.example.test",
    environments: { production: target("production"), "pr-42": target("pr-42") },
  }
  writeFileSync(join(project.dir, ".supatype", "link.json"), JSON.stringify(link))
  calls = []
  environments = [
    { name: "production", apiUrl: "https://production.example.test" },
    { name: "pr-42", apiUrl: "https://pr-42.example.test", expiresAt: "2026-12-25T10:00:00.000Z" },
    { name: "pr-7", apiUrl: "https://pr-7.example.test", expiresAt: "2026-12-20T10:00:00.000Z" },
  ]
})
afterEach(() => project.remove())

describe("isPrPreviewEnvironment", () => {
  it("accepts pr-<n> and nothing else", () => {
    expect(isPrPreviewEnvironment("pr-42")).toBe(true)
    expect(isPrPreviewEnvironment("pr-1")).toBe(true)
    for (const name of ["pr-0", "pr-042", "pr-", "pr-x", "preview", "staging", "xpr-4", "pr-1234567890"]) {
      expect(isPrPreviewEnvironment(name)).toBe(false)
    }
  })
})

describe("envs list", () => {
  it("labels pr-<n> environments as PR previews with their expiry, apart from the others", async () => {
    const run = await runCommand(registerCloud, ["envs", "list"], project.dir)
    expect(run.exitCode).toBeUndefined()
    expect(run.output).toContain("PR previews")
    expect(run.output).toMatch(/pr-42\s+https:\/\/pr-42\.example\.test\s+expires 2026-12-25/)
    expect(run.output).toMatch(/pr-7\s+https:\/\/pr-7\.example\.test\s+expires 2026-12-20/)
    expect(run.output.indexOf("production")).toBeLessThan(run.output.indexOf("PR previews"))
  })

  it("still lists a PR preview from the link when the control plane cannot be reached", async () => {
    environments = []
    const run = await runCommand(registerCloud, ["envs", "list"], project.dir)
    expect(run.output).toContain("PR previews")
    expect(run.output).toContain("pr-42")
  })
})

describe("read commands", () => {
  it("envs use accepts pr-42 when it is linked", async () => {
    const run = await runCommand(registerCloud, ["envs", "use", "pr-42"], project.dir)
    expect(run.exitCode).toBeUndefined()
    expect(loadProjectLink(project.dir)?.defaultEnvironment).toBe("pr-42")
  })
})

describe("envs create pr-42", () => {
  it("is refused with a sentence saying PR previews come from GitHub, and creates nothing", async () => {
    const run = await runCommand(registerCloud, ["envs", "create", "pr-42"], project.dir)
    expect(run.exitCode).toBe(1)
    expect(run.output).toContain(PR_PREVIEWS_FROM_GITHUB)
    expect(PR_PREVIEWS_FROM_GITHUB).toMatch(/PR previews .*GitHub/)
    expect(calls.filter((c) => c.method === "POST")).toEqual([])
  })
})
