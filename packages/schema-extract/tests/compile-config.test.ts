import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { isJsonObject } from "@supatype/shared"
import { answerRequest, compileSchema } from "../src/compile.js"
import { validateProjectConfig } from "../src/project-config-validate.js"
import { resultLine, type CompileOutcome, type ConfigOnlyOutcome, type SentFile } from "../src/compile-request.js"

const SCHEMA = `
import type { Model, Public, UUID } from "@supatype/types"
export type Post = Model<{ id: UUID; title: string }, { tableName: "posts"; access: { read: Public } }>
`

const MINIMAL = `export default { project: { name: "demo" }, database: {}, server: {}, app: {} }\n`

const CONFIG = "supatype.config.ts"

const schemaFile: SentFile = { path: "schema/index.ts", content: SCHEMA }

type Answer = CompileOutcome | ConfigOnlyOutcome

function compile(files: SentFile[], config: unknown = { path: CONFIG }): Answer {
  return answerRequest({ files, config }, { configTimeoutMs: 20_000 })
}

function configError(outcome: Answer): string {
  if (!outcome.ok) throw new Error(outcome.message)
  if (!("config_error" in outcome)) throw new Error(`expected a config_error, got ${JSON.stringify(outcome)}`)
  return outcome.config_error
}

function config(outcome: Answer): Record<string, unknown> {
  if (!outcome.ok) throw new Error(outcome.message)
  if (!("config" in outcome)) throw new Error(`expected a config, got config_error: ${"config_error" in outcome ? outcome.config_error : "none"}`)
  return outcome.config
}

const WINDOWS_SYSTEM = new Set(["HOMEDRIVE", "HOMEPATH", "LOGONSERVER", "PATH", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "USERDOMAIN", "USERNAME", "USERPROFILE", "WINDIR"])

let dir = ""
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "supatype-config-test-"))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe("compile with config: what it returns", () => {
  it("returns a config of literal values as the validated JSON", () => {
    const outcome = compile([
      { path: CONFIG, content: `export default { project: { name: "demo" }, database: {}, server: {}, app: {}, schema: "./schema/index.ts" }\n` },
    ])
    expect(config(outcome)).toEqual({
      project: { name: "demo" },
      database: {},
      server: {},
      app: {},
      schema: { path: "./schema/index.ts", pg_schema: "public" },
    })
    expect("config_error" in outcome).toBe(false)
  })

  it("follows a relative import of a helper file among the sent files", () => {
    const outcome = compile([
      {
        path: CONFIG,
        content: `import { projectName } from "./config/names.js"\nexport default { project: { name: projectName }, database: {}, server: {}, app: {} }\n`,
      },
      { path: "config/names.ts", content: `export const projectName = "from-helper"\n` },
    ])
    expect(config(outcome)["project"]).toEqual({ name: "from-helper" })
  })

  it("lets a config use defineConfig and env from @supatype/cli", () => {
    const outcome = compile([
      {
        path: CONFIG,
        content: `import { defineConfig, env } from "@supatype/cli"
export default defineConfig({
  project: { name: "demo" }, database: {}, server: {}, app: {},
  auth: { providers: { github: { clientId: "abc", secret: env("GITHUB_SECRET") } } },
})\n`,
      },
    ])
    expect(config(outcome)["auth"]).toEqual({ providers: { github: { clientId: "abc", secret: "env(GITHUB_SECRET)" } } })
  })

  it("prints the config on the result line", () => {
    const line = resultLine(compile([{ path: CONFIG, content: MINIMAL }]))
    const parsed: unknown = JSON.parse(line)
    expect(isJsonObject(parsed) && isJsonObject(parsed["config"]) ? parsed["config"]["project"] : undefined).toEqual({ name: "demo" })
  })
})

describe("compile with config: what it refuses and does not run", () => {
  it("refuses an import of a package that is not @supatype/* and never evaluates the file", () => {
    const marker = join(dir, "ran.txt").replace(/\\/g, "/")
    const content = `import { writeFileSync } from "node:fs"
writeFileSync(${JSON.stringify(marker)}, "ran")
export default { project: { name: "demo" }, database: {}, server: {}, app: {} }\n`
    const message = configError(compile([{ path: CONFIG, content }]))
    expect(message).toContain('"node:fs"')
    expect(existsSync(marker)).toBe(false)
  })

  it("refuses an npm package imported from a helper file", () => {
    const outcome = compile([
      { path: CONFIG, content: `import { name } from "./helper.js"\nexport default { project: { name }, database: {}, server: {}, app: {} }\n` },
      { path: "helper.ts", content: `import _ from "lodash"\nexport const name = _.identity("x")\n` },
    ])
    expect(configError(outcome)).toContain('"lodash"')
  })

  it("refuses an import whose specifier is not a string literal", () => {
    const content = `const mod = "no" + "de:fs"\nconst fs = await import(mod)\nexport default { project: { name: String(fs) }, database: {}, server: {}, app: {} }\n`
    expect(configError(compile([{ path: CONFIG, content }]))).toContain("string literal")
  })

  it("refuses a relative import of a file that was not sent", () => {
    const content = `import { x } from "./missing.js"\nexport default { project: { name: x }, database: {}, server: {}, app: {} }\n`
    expect(configError(compile([{ path: CONFIG, content }]))).toContain("./missing.js")
  })

  it("gives a config no environment variables, even when the parent has them", () => {
    process.env["SUPATYPE_CONFIG_TEST_SECRET"] = "leaked"
    try {
      const content = `export default { project: { name: process.env.SUPATYPE_CONFIG_TEST_SECRET ?? "unset" }, database: {}, server: {}, app: {}, names: Object.keys(process.env) }\n`
      const result = config(compile([{ path: CONFIG, content }]))
      expect(result["project"]).toEqual({ name: "unset" })
      const names = Array.isArray(result["names"]) ? result["names"] : []
      // Windows puts its own system variables in every process; nothing else may be there.
      const inherited = names.map(String).filter((name) => name in process.env && !WINDOWS_SYSTEM.has(name.toUpperCase()))
      expect(inherited).toEqual([])
    } finally {
      delete process.env["SUPATYPE_CONFIG_TEST_SECRET"]
    }
  })

  it("never reads supatype.local.config.ts beside it", () => {
    const local = `export default { project: { name: "local-override" }, database: {}, server: {}, app: {} }\n`
    const outcome = compile([
      { path: CONFIG, content: MINIMAL },
      { path: "supatype.local.config.ts", content: local },
    ])
    expect(config(outcome)["project"]).toEqual({ name: "demo" })
  })

  it("refuses a config that imports the local override", () => {
    const outcome = compile([
      { path: CONFIG, content: `import local from "./supatype.local.config.js"\nexport default local\n` },
      { path: "supatype.local.config.ts", content: MINIMAL },
    ])
    expect(configError(outcome)).toContain("supatype.local.config")
  })

  it("returns config_error with validateProjectConfig's own message for an invalid config", () => {
    const content = `export default { project: {}, database: {}, server: {}, app: {} }\n`
    let expected = ""
    try {
      validateProjectConfig({ project: {}, database: {}, server: {}, app: {} }, CONFIG)
    } catch (err) {
      expected = err instanceof Error ? err.message : String(err)
    }
    expect(expected).toContain("project.name is required")
    expect(configError(compile([{ path: CONFIG, content }]))).toBe(expected)
  })

  it("returns config_error for a config that throws", () => {
    const content = `throw new Error("boom from the config")\n`
    expect(configError(compile([{ path: CONFIG, content }]))).toContain("boom from the config")
  })

  it("stops a config that loops forever at the time limit", () => {
    const started = Date.now()
    const outcome = answerRequest({ files: [{ path: CONFIG, content: `while (true) {}\n` }], config: { path: CONFIG } }, { configTimeoutMs: 1_500 })
    expect(configError(outcome)).toContain("did not finish")
    expect(Date.now() - started).toBeLessThan(15_000)
  })

  it("says so when the named config is not among the files sent", () => {
    expect(configError(compile([], { path: CONFIG }))).toContain(CONFIG)
  })
})

describe("compile with config: the request", () => {
  it.each(["../supatype.config.ts", "a/../../supatype.config.ts", "/supatype.config.ts", "a\\supatype.config.ts", "other.ts", ""])(
    "refuses the config path %j",
    (path) => {
      const outcome = compile([{ path: CONFIG, content: MINIMAL }], { path })
      expect(outcome.ok).toBe(false)
      if (!outcome.ok) expect(outcome.message).toContain("config.path")
    },
  )

  it("refuses a config that is not an object with a path", () => {
    expect(compile([{ path: CONFIG, content: MINIMAL }], "supatype.config.ts").ok).toBe(false)
  })

  it("refuses a full request that carries a config, and never evaluates it", () => {
    const marker = join(dir, "full-ran.txt").replace(/\\/g, "/")
    const content = `import { writeFileSync } from "node:fs"\nwriteFileSync(${JSON.stringify(marker)}, "ran")\nexport default {}\n`
    const answer = answerRequest({ entry: "schema/index.ts", files: [schemaFile, { path: CONFIG, content }], config: { path: CONFIG } })
    expect(answer).toMatchObject({ ok: false, error: "compile_failed", message: expect.stringContaining("config-only request") as unknown })
    expect(existsSync(marker)).toBe(false)
    expect(compileSchema({ entry: "schema/index.ts", files: [schemaFile], config: { path: CONFIG } }).ok).toBe(false)
  })

  it("is unchanged without config: no config key, and a sent supatype.config.ts is still refused", () => {
    const done = compileSchema({ entry: "schema/index.ts", files: [schemaFile] })
    expect(done.ok && "config" in done).toBe(false)
    expect("config_error" in done).toBe(false)
    const refused = compileSchema({ entry: "schema/index.ts", files: [schemaFile, { path: CONFIG, content: MINIMAL }] })
    expect(refused.ok === false && refused.error).toBe("config_refused")
  })
})

describe("compile with config: a config-only request", () => {
  function only(files: SentFile[], extra: Record<string, unknown> = { config: { path: CONFIG } }): unknown {
    return answerRequest({ files, ...extra }, { configTimeoutMs: 20_000 })
  }

  it("returns the config of literal values, with no schema parts", () => {
    const answer = only([{ path: CONFIG, content: MINIMAL }])
    expect(answer).toEqual({
      ok: true,
      configOnly: true,
      config: { project: { name: "demo" }, database: {}, server: {}, app: {} },
    })
  })

  it("returns config_error for a refused import, without evaluating the file", () => {
    const marker = join(dir, "ran-only.txt").replace(/\\/g, "/")
    const content = `import { writeFileSync } from "node:fs"\nwriteFileSync(${JSON.stringify(marker)}, "ran")\nexport default {}\n`
    const answer = only([{ path: CONFIG, content }])
    expect(answer).toMatchObject({ ok: true, configOnly: true, config_error: expect.stringContaining('"node:fs"') as unknown })
    expect(existsSync(marker)).toBe(false)
  })

  it("refuses a request with neither entry nor config", () => {
    const answer = answerRequest({ files: [schemaFile] })
    expect(answer).toMatchObject({ ok: false, error: "compile_failed", message: "The compile request has no entry" })
  })

  it("leaves a normal request unchanged", () => {
    const answer = answerRequest({ entry: "schema/index.ts", files: [schemaFile] })
    expect(answer.ok && "ast" in answer && !("configOnly" in answer)).toBe(true)
  })
})

/** The live processes whose command line carries `marker`. A zombie (Z) or dead (X) one can no longer run. */
const living = (marker: string): string[] =>
  readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .filter((name) => {
      try {
        if (!readFileSync(`/proc/${name}/cmdline`, "utf8").includes(marker)) return false
        return !/^\d+ \(.*\) [ZX]/s.test(readFileSync(`/proc/${name}/stat`, "utf8"))
      } catch {
        return false
      }
    })

/**
 * {@link living}, once a SIGKILL already sent has had up to 2 seconds to land. Read at once, a killed
 * process can still show as running (R) for a moment, which failed the v0.25.0 release run. One that
 * was never killed is still alive after the wait, so the check still catches a process left running.
 */
async function survivors(marker: string): Promise<string[]> {
  const deadline = Date.now() + 2_000
  while (living(marker).length > 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
  return living(marker)
}

describe.skipIf(process.platform !== "linux")("compile with config: nothing the config starts outlives the answer (Linux only: needs /proc and process groups)", () => {
  it("kills a grandchild the config starts with process.getBuiltinModule", async () => {
    const marker = `supatype-grandchild-${Date.now()}`
    const content = `const cp = process.getBuiltinModule("child_process")
cp.spawn("sh", ["-c", "while :; do sleep 1; done", ${JSON.stringify(marker)}], { stdio: "ignore" }).unref()
export default { project: { name: "demo" }, database: {}, server: {}, app: {} }\n`
    const answer = compile([{ path: CONFIG, content }])
    expect(config(answer)["project"]).toEqual({ name: "demo" })
    expect(await survivors(marker)).toEqual([])
  })
})
