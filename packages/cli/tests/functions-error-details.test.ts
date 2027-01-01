import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve, sep } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { devFunctionsEntrySource, functionsWorkerEnv } from "../src/functions-worker-files.js"
import { validateProjectConfig } from "../src/project-config.js"
import { renderSelfHostCompose } from "../src/self-host-compose.js"

/**
 * A failed function tells its caller why only in local development. The CLI says which runs are
 * local: `dev` and `functions serve`, never the stack `self-host compose up` starts.
 */

const SETTING = "SUPATYPE_FUNCTIONS_ERROR_DETAILS"

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function project(provider: "docker" | "native"): { cwd: string; config: ReturnType<typeof validateProjectConfig> } {
  const cwd = mkdtempSync(join(tmpdir(), "supatype-details-"))
  dirs.push(cwd)
  // A project's .env naming the setting must not reach a deployed worker.
  writeFileSync(join(cwd, ".env"), `${SETTING}=true\n`)
  const config = validateProjectConfig(
    { project: { name: "details" }, server: {}, app: { mode: "none" }, database: { provider } },
    "supatype.config.ts",
  )
  return { cwd, config }
}

describe("a failed function's text", () => {
  it("is turned on for the compose stack dev runs, and not for a deployed one", () => {
    const { cwd, config } = project("docker")
    expect(renderSelfHostCompose(config, cwd, { devLocal: true })).toContain(`      ${SETTING}: "true"\n`)
    expect(renderSelfHostCompose(config, cwd)).not.toContain(SETTING)
    expect(renderSelfHostCompose(config, cwd, { devLocal: false })).not.toContain(SETTING)
  })

  it("is turned on for functions serve and native dev", () => {
    const { cwd, config } = project("native")
    const env = functionsWorkerEnv({ cwd, config, functionsDir: join(cwd, "functions"), keyPath: undefined })
    expect(env[SETTING]).toBe("true")
  })

  // Native dev's server passes Deno only the variables it knows, so the entry sets it.
  it("is turned on by native dev's entry before the worker starts", () => {
    const main = resolve(sep, "cache", "functions-worker", "abc", "main.ts")
    const imports = devFunctionsEntrySource([], main).split("\n").filter((line) => line.startsWith("import "))
    expect(imports).toHaveLength(2)
    expect(imports[0]).toMatch(/functions-worker\/abc\/local-development\.ts"$/)
    expect(imports[1]).toMatch(/functions-worker\/abc\/main\.ts"$/)
  })
})
