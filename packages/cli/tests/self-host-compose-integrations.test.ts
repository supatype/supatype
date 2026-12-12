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
  name: "shop",
  events: {
    signature: { style: "hmac-base64", header: "x-sig", secret: "env(SHOP_SECRET)" },
    id: { header: "x-id" },
    topic: { header: "x-topic" },
  },
}
`

function project(definition: string | undefined): string {
  const cwd = mkdtempSync(join(tmpdir(), "supatype-compose-integrations-"))
  dirs.push(cwd)
  if (definition !== undefined) {
    mkdirSync(join(cwd, "integrations", "shop"), { recursive: true })
    writeFileSync(join(cwd, "integrations", "shop", "index.ts"), definition)
  }
  return cwd
}

const config = projectConfig({ server: { mode: "standalone" } })

describe("the server service's integration secrets", () => {
  it("names one SUPATYPE_INTEGRATION_ variable per env() name, reading its value from .env", () => {
    const cwd = project(DEFINITION)
    writeFileSync(join(cwd, ".env"), "SHOP_SECRET=never-in-the-compose-file\n")
    const compose = renderSelfHostCompose(config, cwd)
    expect(compose).toContain('SUPATYPE_INTEGRATION_SHOP_SECRET: "${SHOP_SECRET:-}"')
    expect(compose).not.toContain("never-in-the-compose-file")
  })

  it("adds no integration variable to a project with no definitions", () => {
    expect(renderSelfHostCompose(config, project(undefined))).not.toContain("SUPATYPE_INTEGRATION_")
  })
})
