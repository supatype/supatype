import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { renderSelfHostCompose } from "../src/self-host-compose.js"
import { projectConfig } from "./support/project-config.js"

/**
 * The secrets an integration definition names with `env("NAME")` reach the server container as
 * `SUPATYPE_INTEGRATION_<NAME>`, read from `.env` by compose. The file names the variable and never
 * holds the value.
 */
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const DEFINITION = `export default {
  name: "acme",
  events: {
    signature: { style: "hmac-base64", header: "x-sig", secret: "env(ACME_SECRET)" },
    id: { header: "x-id" },
    topic: { header: "x-topic" },
  },
}
`

function project(definition: string | undefined): string {
  const cwd = mkdtempSync(join(tmpdir(), "supatype-compose-integrations-"))
  dirs.push(cwd)
  if (definition !== undefined) {
    mkdirSync(join(cwd, "integrations", "acme"), { recursive: true })
    writeFileSync(join(cwd, "integrations", "acme", "index.ts"), definition)
  }
  return cwd
}

const config = projectConfig({ server: { mode: "standalone" } })

describe("the server service's integration secrets", () => {
  it("names one SUPATYPE_INTEGRATION_ variable per env() name, reading its value from .env", () => {
    const cwd = project(DEFINITION)
    writeFileSync(join(cwd, ".env"), "ACME_SECRET=never-in-the-compose-file\n")
    const compose = renderSelfHostCompose(config, cwd)
    expect(compose).toContain('SUPATYPE_INTEGRATION_ACME_SECRET: "${ACME_SECRET:-}"')
    expect(compose).not.toContain("never-in-the-compose-file")
  })

  it("adds no integration variable to a project with no definitions", () => {
    expect(renderSelfHostCompose(config, project(undefined))).not.toContain("SUPATYPE_INTEGRATION_")
  })
})

describe("the site rebuild target's secret", () => {
  it("reaches the server as SUPATYPE_INTEGRATION_<NAME>, read from .env, with no value in the file", () => {
    const cwd = project(undefined)
    writeFileSync(join(cwd, ".env"), "SITE_GITHUB_TOKEN=ghp_never-in-the-compose-file\n")
    const withTarget = projectConfig({
      server: { mode: "standalone" },
      build: { rebuild: { target: { kind: "github", repo: "acme/site", token: "env(SITE_GITHUB_TOKEN)" } } },
    })
    const compose = renderSelfHostCompose(withTarget, cwd)
    expect(compose).toContain('SUPATYPE_INTEGRATION_SITE_GITHUB_TOKEN: "${SITE_GITHUB_TOKEN:-}"')
    expect(compose).not.toContain("ghp_never-in-the-compose-file")
  })
})

describe("the control plane's address for the server", () => {
  it("sets SUPATYPE_SERVER_URL on the control plane, pointing at the server service", () => {
    const compose = renderSelfHostCompose(config, project(undefined))
    const start = compose.indexOf("\n  control-plane:")
    const block = compose.slice(start, compose.indexOf("\n  server:", start))
    expect(block).toContain("SUPATYPE_SERVER_URL: http://server:9999")
    expect(block).toContain("SUPATYPE_SERVICE_ROLE_KEY")
  })
})
