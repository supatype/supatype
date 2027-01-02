import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { projectConfig } from "./support/project-config.js"
import { mockSite, sendJson, type MockSite } from "./support/site-server.js"
import { runCommand, tempProject } from "./support/command-run.js"

vi.mock("../src/config.js", async (importOriginal) => ({ ...(await importOriginal<object>()), loadConfig: () => projectConfig() }))

const { registerDeploy } = await import("../src/commands/deploy.js")
const { registerSite } = await import("../src/commands/site.js")

/**
 * A subcommand whose parent command also declares `--env` still acts on the environment the line
 * names: `deploy status|rollback|logs` and `site rebuild test|resume`.
 */
let project: { dir: string; remove: () => void }
let site: MockSite

beforeEach(async () => {
  project = tempProject("subcommand-env")
  mkdirSync(join(project.dir, ".supatype"), { recursive: true })
  site = await mockSite((_req, res) => sendJson(res, 200, { data: { outcome: "delivered", status: null, paused: false } }))
  const environment = (name: string) => ({ name, apiUrl: site.base, linkedAt: "2026-01-01T00:00:00Z" })
  writeFileSync(join(project.dir, ".supatype", "link.json"), JSON.stringify({
    version: 1, kind: "cloud", projectRef: "demo", defaultEnvironment: "production", token: "pat", cloudApiUrl: site.base,
    environments: { production: environment("production"), staging: environment("staging") },
  }))
  vi.stubEnv("SUPATYPE_ACCESS_TOKEN", "")
  vi.stubEnv("SUPATYPE_TOKEN", "")
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await site.close()
  project.remove()
})

async function environmentSent(register: typeof registerDeploy, line: string): Promise<unknown> {
  await runCommand(register, line.split(" "), project.dir)
  return site.seen[0]?.headers["x-supatype-environment"]
}

describe("the environment a deploy subcommand acts on", () => {
  it.each([
    "deploy status --env staging",
    "deploy rollback --env staging",
    "deploy logs v1 --env staging",
    "deploy --env staging rollback",
    "deploy rollback --environment staging",
  ])("%s", async (line) => {
    expect(await environmentSent(registerDeploy, line)).toBe("staging")
  })

  it("is the link's default when the line names none", async () => {
    expect(await environmentSent(registerDeploy, "deploy rollback")).toBe("production")
  })
})

describe("the environment a site rebuild subcommand acts on", () => {
  it.each(["site rebuild test --env staging", "site rebuild resume --env staging"])("%s", async (line) => {
    expect(await environmentSent(registerSite, line)).toBe("staging")
  })
})
