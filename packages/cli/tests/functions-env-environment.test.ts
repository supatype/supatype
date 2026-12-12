import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Command } from "commander"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { runCommand, tempProject } from "./support/command-run.js"
import { registerFunctions } from "../src/commands/functions.js"

/**
 * `functions env list|set|unset --env <name>` (decision N8): function variables belong to an
 * environment, so on a Cloud link the request names it in X-Supatype-Environment, as `functions deploy
 * --env` does. Without --env the request is production's, as it always was.
 */
let project: { dir: string; remove: () => void }
let requests: { method: string; url: string; environment: string | null }[] = []

const CONFIG = `export default { project: { name: "acme" }, database: { provider: "docker" }, server: { mode: "dev" }, app: { mode: "none" } }\n`

function linkCloud(): void {
  mkdirSync(join(project.dir, ".supatype"), { recursive: true })
  const apiUrl = "https://api.example.test"
  const linked = (name: string) => ({ name, apiUrl, token: "svc-key", linkedAt: "2026-01-01T00:00:00Z" })
  writeFileSync(
    join(project.dir, ".supatype", "link.json"),
    JSON.stringify({
      version: 1,
      kind: "cloud",
      projectRef: "acme",
      defaultEnvironment: "production",
      cloudApiUrl: apiUrl,
      environments: { production: linked("production"), staging: linked("staging") },
    }),
  )
}

beforeEach(() => {
  project = tempProject("functions-env-environment")
  writeFileSync(join(project.dir, "supatype.config.ts"), CONFIG)
  vi.stubEnv("SUPATYPE_ACCESS_TOKEN", "cloud-token")
  requests = []
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    requests.push({ method: init?.method ?? "GET", url: String(url), environment: new Headers(init?.headers).get("X-Supatype-Environment") })
    return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } }))
  })
  linkCloud()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  project.remove()
})

describe("functions env --env on a Cloud link", () => {
  it.each([
    ["list", ["functions", "env", "list", "--env", "staging"], "GET", "/functions/env"],
    ["set", ["functions", "env", "set", "KEY=v", "--env", "staging"], "POST", "/functions/env"],
    ["unset", ["functions", "env", "unset", "KEY", "--env", "staging"], "DELETE", "/functions/env/KEY"],
    ["list for a function", ["functions", "env", "list", "--function", "hello", "--env", "staging"], "GET", "/functions/hello/env"],
  ])("sends X-Supatype-Environment: staging on %s", async (_name, argv, method, path) => {
    const run = await runCommand(registerFunctions, argv, project.dir)
    expect(run.exitCode).toBeUndefined()
    expect(requests).toEqual([{ method, url: `https://api.example.test/api/v1/projects/acme${path}`, environment: "staging" }])
  })

  it("names the environment in what a set says", async () => {
    const run = await runCommand(registerFunctions, ["functions", "env", "set", "KEY=v", "--env", "staging"], project.dir)
    expect(run.output).toContain("Set KEY for project acme (staging).")
  })

  it("sends production without --env, as before", async () => {
    await runCommand(registerFunctions, ["functions", "env", "list"], project.dir)
    expect(requests.map((r) => r.environment)).toEqual(["production"])
  })
})

describe("the functions env help", () => {
  function helpOf(...path: string[]): string {
    const program = new Command().name("supatype")
    registerFunctions(program)
    let command: Command = program
    for (const name of path) command = command.commands.find((sub) => sub.name() === name) ?? command
    return command.helpInformation().replace(/\s+/g, " ")
  }

  it.each(["list", "set", "unset"])("offers --env and says staging and preview hold their own on `env %s`", (sub) => {
    const help = helpOf("functions", "env", sub)
    expect(help).toContain("--env <name>")
    expect(help).toMatch(/each environment holds its own variables: staging and preview start empty/)
  })
})
