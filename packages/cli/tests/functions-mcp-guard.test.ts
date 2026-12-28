import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { runCommand, tempProject } from "./support/command-run.js"
import { registerFunctions } from "../src/commands/functions.js"
import { digestValue as sha256Hex } from "../src/env-managed-record.js"
import { localHashes, overwrittenMcpDeploys } from "../src/functions-mcp-guard.js"

/**
 * `functions deploy` to Supatype Cloud: it names the environment (`X-Supatype-Environment`, as `push`
 * does), and refuses a function whose last deploy came from the hosted MCP when the local files differ
 * from what the MCP deployed, unless `--force-over-mcp`.
 */

const ENTRY = "export default () => 1\n"
const HELPER = "export const help = 1\n"

describe("which functions the MCP deployed last, and differ", () => {
  const sent = { name: "hello", source: ENTRY, files: { "index.ts": ENTRY, "lib/a.ts": HELPER } }
  const same = { "index.ts": sha256Hex(ENTRY), "lib/a.ts": sha256Hex(HELPER) }

  it("hashes every module by its path, the entry as index.ts", () => {
    expect(localHashes(sent)).toEqual(same)
    expect(localHashes({ name: "solo", source: ENTRY })).toEqual({ "index.ts": sha256Hex(ENTRY) })
  })

  it("names a function the MCP deployed whose files differ", () => {
    const listed = [{ name: "hello", lastDeployedVia: "mcp", files: { ...same, "index.ts": sha256Hex("changed") } }]
    expect(overwrittenMcpDeploys(listed, [sent])).toEqual(["hello"])
  })

  it("names one the MCP gave a module the project does not have, and one it removed", () => {
    expect(overwrittenMcpDeploys([{ name: "hello", lastDeployedVia: "mcp", files: { ...same, "extra.ts": sha256Hex("x") } }], [sent])).toEqual(["hello"])
    expect(overwrittenMcpDeploys([{ name: "hello", lastDeployedVia: "mcp", files: { "index.ts": same["index.ts"] ?? "" } }], [sent])).toEqual(["hello"])
  })

  it("leaves alone a function whose files match, one the CLI deployed, a new one, and an older Cloud's answer", () => {
    expect(overwrittenMcpDeploys([{ name: "hello", lastDeployedVia: "mcp", files: same }], [sent])).toEqual([])
    expect(overwrittenMcpDeploys([{ name: "hello", lastDeployedVia: "cli", files: { "index.ts": sha256Hex("x") } }], [sent])).toEqual([])
    expect(overwrittenMcpDeploys([{ name: "other", lastDeployedVia: "mcp", files: { "index.ts": sha256Hex("x") } }], [sent])).toEqual([])
    expect(overwrittenMcpDeploys([{ name: "hello" }], [sent])).toEqual([])
  })
})

let project: { dir: string; remove: () => void }
let requests: { method: string; url: string; environment: string | null }[] = []
let listAnswer: unknown = []

const CONFIG = `export default { project: { name: "acme" }, database: { provider: "docker" }, server: { mode: "dev" }, app: { mode: "none" } }\n`
const API = "https://api.example.test"

function linkCloud(): void {
  mkdirSync(join(project.dir, ".supatype"), { recursive: true })
  const environment = (name: string) => ({ name, apiUrl: `https://${name}.example.test`, token: "svc-key", linkedAt: "2026-01-01T00:00:00Z" })
  writeFileSync(
    join(project.dir, ".supatype", "link.json"),
    JSON.stringify({
      version: 1,
      kind: "cloud",
      projectRef: "acme",
      defaultEnvironment: "production",
      cloudApiUrl: API,
      environments: { production: environment("production"), staging: environment("staging") },
    }),
  )
}

function writeFunction(): void {
  mkdirSync(join(project.dir, "functions", "hello"), { recursive: true })
  writeFileSync(join(project.dir, "functions", "hello", "index.ts"), ENTRY)
}

const posted = () => requests.filter((r) => r.method === "POST")

beforeEach(() => {
  project = tempProject("functions-mcp-guard")
  writeFileSync(join(project.dir, "supatype.config.ts"), CONFIG)
  writeFunction()
  linkCloud()
  vi.stubEnv("SUPATYPE_ACCESS_TOKEN", "cloud-token")
  requests = []
  listAnswer = []
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    requests.push({ method, url: String(url), environment: new Headers(init?.headers).get("X-Supatype-Environment") })
    const body = method === "GET" ? { data: listAnswer } : { data: [] }
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }))
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  project.remove()
})

describe("functions deploy to Cloud", () => {
  it("sends the environment it was told to deploy to, on the check and on the deploy", async () => {
    const run = await runCommand(registerFunctions, ["functions", "deploy", "--env", "staging"], project.dir)
    expect(run.exitCode).toBeUndefined()
    expect(requests.map((r) => [r.method, r.environment])).toEqual([["GET", "staging"], ["POST", "staging"]])
  })

  it("deploys to the linked default environment without --env", async () => {
    await runCommand(registerFunctions, ["functions", "deploy"], project.dir)
    expect(posted().map((r) => r.environment)).toEqual(["production"])
  })

  it("refuses a function the MCP deployed last when the local files differ, deploying nothing", async () => {
    listAnswer = [{ name: "hello", version: 3, lastDeployedVia: "mcp", files: { "index.ts": sha256Hex("changed by the agent\n") } }]
    const run = await runCommand(registerFunctions, ["functions", "deploy", "--env", "staging"], project.dir)
    expect(run.exitCode).toBe(1)
    expect(posted()).toEqual([])
    expect(run.output).toContain("hello")
    expect(run.output).toContain("hosted MCP")
    expect(run.output).toContain("supatype pull --deployed")
    expect(run.output).toContain("--force-over-mcp")
  })

  it("deploys it anyway with --force-over-mcp, and does not even ask the list", async () => {
    listAnswer = [{ name: "hello", version: 3, lastDeployedVia: "mcp", files: { "index.ts": sha256Hex("changed by the agent\n") } }]
    const run = await runCommand(registerFunctions, ["functions", "deploy", "--force-over-mcp"], project.dir)
    expect(run.exitCode).toBeUndefined()
    expect(requests.map((r) => r.method)).toEqual(["POST"])
  })

  it("deploys a function the MCP deployed last when the local files are what it deployed", async () => {
    listAnswer = [{ name: "hello", version: 3, lastDeployedVia: "mcp", files: { "index.ts": sha256Hex(ENTRY) } }]
    const run = await runCommand(registerFunctions, ["functions", "deploy"], project.dir)
    expect(run.exitCode).toBeUndefined()
    expect(posted()).toHaveLength(1)
  })

  it("carries on against a Cloud that does not say how a function was deployed", async () => {
    listAnswer = [{ name: "hello", version: 3 }]
    const run = await runCommand(registerFunctions, ["functions", "deploy"], project.dir)
    expect(run.exitCode).toBeUndefined()
    expect(posted()).toHaveLength(1)
  })

  it("lists, deletes and reads logs in the environment --env names", async () => {
    await runCommand(registerFunctions, ["functions", "list", "--env", "staging"], project.dir)
    await runCommand(registerFunctions, ["functions", "delete", "hello", "--env", "staging"], project.dir)
    await runCommand(registerFunctions, ["functions", "logs", "hello", "--env", "staging"], project.dir)
    expect(requests.map((r) => [r.method, r.environment])).toEqual([["GET", "staging"], ["DELETE", "staging"], ["GET", "staging"]])
  })
})

describe("which sources count as an agent's", () => {
  const sent = { name: "hello", source: ENTRY }
  const theirs = { "index.ts": sha256Hex("changed by the agent\n") }

  it.each(["mcp", "builder", "something-new"])("names a function last deployed via %s", (lastDeployedVia) => {
    expect(overwrittenMcpDeploys([{ name: "hello", lastDeployedVia, files: theirs }], [sent])).toEqual(["hello"])
  })

  it.each(["cli", "github", null, undefined])("leaves alone a function last deployed via %s", (lastDeployedVia) => {
    expect(overwrittenMcpDeploys([{ name: "hello", lastDeployedVia, files: theirs }], [sent])).toEqual([])
  })
})

describe("who the functions refusal names", () => {
  const theirs = { "index.ts": sha256Hex("changed by the agent\n") }

  it.each([
    [{ lastDeployedVia: "mcp" }, "came from the hosted MCP,"],
    [{ lastDeployedVia: "mcp", agent: "builder" }, "came from the Supatype app builder,"],
    [{ lastDeployedVia: "mcp", agent: "something-new" }, "came from another agent,"],
    [{ lastDeployedVia: "something-new" }, "came from another agent,"],
  ])("words %o", async (row, words) => {
    listAnswer = [{ name: "hello", version: 3, files: theirs, ...row }]
    const run = await runCommand(registerFunctions, ["functions", "deploy"], project.dir)
    expect(run.exitCode).toBe(1)
    expect(posted()).toEqual([])
    expect(run.output).toContain(words)
  })
})
