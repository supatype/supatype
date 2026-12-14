import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { runCommand, tempProject } from "./support/command-run.js"

type Call = { path: string; method: string; body: unknown }
let calls: Call[] = []
let interactive = true
let answer = true
const asked: string[] = []

vi.mock("../src/target-client.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/target-client.js")>()
  return {
    ...actual,
    targetFetch: async (_base: string, _prefix: string, opts: { path: string; method?: string; body?: unknown }) => {
      calls.push({ path: opts.path, method: opts.method ?? "GET", body: opts.body })
      return opts.method === "POST" ? {} : [{ name: "preview", apiUrl: "https://preview.example.test" }]
    },
  }
})
vi.mock("../src/ui/interactive.js", () => ({ isInteractive: () => interactive }))
vi.mock("../src/ui/confirm.js", () => ({
  confirm: async (question: string) => {
    asked.push(question)
    return answer
  },
}))

import { registerCloud } from "../src/commands/cloud.js"
import { PREVIEW_COST_NOTICE } from "../src/preview-cost.js"

/**
 * Preview billing D11: a preview is billed by the hour, so `envs create preview` prints the cost notice
 * and asks first. `--yes` skips the question, never the notice. Staging is not billed by the hour.
 */
let project: { dir: string; remove: () => void }

beforeEach(() => {
  project = tempProject("envs-cost")
  mkdirSync(join(project.dir, ".supatype"), { recursive: true })
  const link = {
    version: 1, kind: "cloud", projectRef: "acme", defaultEnvironment: "production", token: "pat", cloudApiUrl: "https://api.example.test",
    environments: { production: { name: "production", apiUrl: "https://api.example.test", linkedAt: "2026-01-01T00:00:00Z" } },
  }
  writeFileSync(join(project.dir, ".supatype", "link.json"), JSON.stringify(link))
  calls = []
  asked.length = 0
  interactive = true
  answer = true
})
afterEach(() => project.remove())

const posts = (): Call[] => calls.filter((c) => c.method === "POST")

describe("envs create preview", () => {
  it("prints the cost notice, asks, and creates the preview when the answer is yes", async () => {
    const run = await runCommand(registerCloud, ["envs", "create", "preview"], project.dir)
    expect(run.output).toContain(PREVIEW_COST_NOTICE)
    expect(asked).toHaveLength(1)
    expect(posts()).toHaveLength(1)
  })

  it("creates nothing when the answer is no", async () => {
    answer = false
    const run = await runCommand(registerCloud, ["envs", "create", "preview"], project.dir)
    expect(run.output).toContain(PREVIEW_COST_NOTICE)
    expect(posts()).toEqual([])
    expect(run.exitCode).toBeUndefined()
  })

  it("with --yes prints the notice but does not ask", async () => {
    const run = await runCommand(registerCloud, ["envs", "create", "preview", "--yes"], project.dir)
    expect(run.output).toContain(PREVIEW_COST_NOTICE)
    expect(asked).toEqual([])
    expect(posts()).toHaveLength(1)
  })

  it("refuses without a terminal to ask in unless --yes is given, and says so", async () => {
    interactive = false
    const run = await runCommand(registerCloud, ["envs", "create", "preview"], project.dir)
    expect(run.exitCode).toBe(1)
    expect(run.output).toContain("--yes")
    expect(posts()).toEqual([])
  })
})

describe("envs create staging", () => {
  it("neither prints the notice nor asks", async () => {
    const run = await runCommand(registerCloud, ["envs", "create", "staging"], project.dir)
    expect(run.output).not.toContain("preview environment costs")
    expect(asked).toEqual([])
    expect(posts()).toHaveLength(1)
  })
})

describe("PREVIEW_COST_NOTICE", () => {
  it("is the control plane's notice, as its fixture holds it", () => {
    const fixture = readFileSync(join(import.meta.dirname, "fixtures", "preview-cost-notice.txt"), "utf8").trim()
    expect(PREVIEW_COST_NOTICE).toBe(fixture)
  })

  it("says the full 7 days cost up to 2.27, from 169 clock hours", () => {
    expect(PREVIEW_COST_NOTICE).toContain("awake or asleep, up to 2.27 for its full 7 days.")
    expect(PREVIEW_COST_NOTICE).not.toContain("about 2.26")
  })
})
