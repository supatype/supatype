import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { manifestMaps } from "@supatype/schema-extract/manifest-maps"
import { mergeProjectConfig, validateProjectConfig, type SupatypeProjectConfig } from "../src/project-config.js"
import { validateScheduleFunctions } from "../src/schedules-config.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"

/**
 * `schedules` in `supatype.config.ts`: timed jobs, checked when the config is read. A job is a
 * function and either an `every` interval or a `cron` expression, never both and never neither.
 */
const config = (schedules?: unknown): SupatypeProjectConfig =>
  validateProjectConfig(
    {
      project: { name: "acme" },
      server: { mode: "standalone" },
      app: { mode: "none" },
      database: { provider: "docker" },
      versions: { postgres: "17.2", deno: DENO_RELEASE_PIN },
      ...(schedules !== undefined && { schedules }),
    },
    "supatype.config.ts",
  )

describe("schedules validation", () => {
  it("accepts an interval, a cron expression and a timeout", () => {
    const schedules = {
      poll: { function: "poll-stock", every: "15m", timeout: 5000 },
      "nightly-report": { function: "nightly", cron: "0 3 * * *" },
    }
    expect(config(schedules).schedules).toEqual(schedules)
  })

  it("accepts a config with no schedules key", () => {
    expect(config().schedules).toBeUndefined()
  })

  it("refuses schedules that is not an object, and a job that is not", () => {
    expect(() => config("nightly")).toThrow("supatype.config.ts: schedules must be an object of job name")
    expect(() => config({ nightly: "0 3 * * *" })).toThrow("schedules.nightly must be an object")
  })

  it("refuses a job name that is not a name", () => {
    expect(() => config({ "Nightly Report": { function: "f", every: "1h" } })).toThrow("is not a job name")
  })

  it("refuses a key that is not a setting", () => {
    expect(() => config({ poll: { function: "f", every: "1h", retries: 3 } })).toThrow("schedules.poll.retries is not a setting (function, timeout, every, cron)")
  })

  it("refuses a job with no function", () => {
    expect(() => config({ poll: { every: "1h" } })).toThrow("schedules.poll.function must name an edge function (a directory under the functions folder)")
    expect(() => config({ poll: { function: " ", every: "1h" } })).toThrow("schedules.poll.function must name an edge function")
  })

  it("refuses a job with both every and cron, or neither", () => {
    expect(() => config({ poll: { function: "f", every: "1h", cron: "* * * * *" } })).toThrow("schedules.poll needs exactly one of every and cron")
    expect(() => config({ poll: { function: "f" } })).toThrow("schedules.poll needs exactly one of every and cron")
  })

  it("refuses an interval under a minute, and one that is not a whole duration", () => {
    expect(() => config({ poll: { function: "f", every: "30s" } })).toThrow('schedules.poll.every must be at least 60 seconds ("1m"), got "30s"')
    expect(() => config({ poll: { function: "f", every: "59s" } })).toThrow("at least 60 seconds")
    expect(() => config({ poll: { function: "f", every: "1.5m" } })).toThrow("must be a whole duration")
    expect(() => config({ poll: { function: "f", every: 900 } })).toThrow("must be a whole duration")
  })

  it("refuses an interval over 366 days and accepts exactly 366 days", () => {
    expect(() => config({ poll: { function: "f", every: "367d" } })).toThrow("schedules.poll.every must be at most 31622400 seconds (366 days)")
    expect(config({ poll: { function: "f", every: "366d" } }).schedules).toBeDefined()
  })

  it("accepts an interval of exactly a minute", () => {
    expect(config({ poll: { function: "f", every: "60s" } }).schedules).toBeDefined()
  })

  it("refuses a cron expression that does not parse, saying why", () => {
    expect(() => config({ poll: { function: "f", cron: "0 3 * *" } })).toThrow('schedules.poll.cron "0 3 * *": has 4 fields')
    expect(() => config({ poll: { function: "f", cron: "61 * * * *" } })).toThrow("minute: ")
    expect(() => config({ poll: { function: "f", cron: 5 } })).toThrow("schedules.poll.cron must be a string")
  })

  it("refuses a timeout that is not a whole number of milliseconds", () => {
    for (const timeout of [0, -1, 1.5, "5s"]) {
      expect(() => config({ poll: { function: "f", every: "1h", timeout } })).toThrow("schedules.poll.timeout must be a whole number of milliseconds")
    }
  })
})

describe("schedules in a merged config and in the manifest", () => {
  it("merges a local config's jobs over the base a job at a time", () => {
    const base = config({ poll: { function: "f", every: "1h" }, keep: { function: "g", every: "2h" } })
    const merged = mergeProjectConfig(base, { schedules: { poll: { function: "local", every: "5m" } } })
    expect(Object.keys(merged.schedules ?? {}).sort()).toEqual(["keep", "poll"])
    expect(merged.schedules?.["poll"]).toMatchObject({ function: "local" })
  })

  it("compiles to the manifest's schedules with every in whole seconds", () => {
    const maps = manifestMaps({ models: [] }, config({ poll: { function: "f", every: "15m" }, nightly: { function: "g", cron: "0 3  * * *" } }))
    expect(maps.schedules).toEqual({
      poll: { function: "f", timeout: 10000, every: 900 },
      nightly: { function: "g", timeout: 10000, cron: "0 3 * * *" },
    })
  })
})

describe("validateScheduleFunctions", () => {
  const roots: string[] = []
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })

  function project(...functions: string[]): { cwd: string; dirs: string[] } {
    const cwd = mkdtempSync(join(tmpdir(), "supatype-schedules-"))
    roots.push(cwd)
    for (const name of functions) {
      mkdirSync(join(cwd, "functions", name), { recursive: true })
      writeFileSync(join(cwd, "functions", name, "index.ts"), "export default () => new Response(null, { status: 204 })\n")
    }
    return { cwd, dirs: [join(cwd, "functions"), join(cwd, "supatype/functions")] }
  }

  it("is empty when every job's function is an edge function", () => {
    const { cwd, dirs } = project("nightly")
    expect(validateScheduleFunctions(config({ a: { function: "nightly", every: "1h" } }), dirs, cwd)).toEqual([])
  })

  it("names each job whose function has no index.ts in the functions folder", () => {
    const { cwd, dirs } = project("nightly")
    mkdirSync(join(cwd, "functions", "empty"))
    const lines = validateScheduleFunctions(
      config({ a: { function: "nightly", every: "1h" }, b: { function: "gone", every: "1h" }, c: { function: "empty", cron: "* * * * *" } }),
      dirs,
      cwd,
    )
    expect(lines).toEqual([
      '  schedules.b → "gone" (no functions/gone/index.ts or functions/gone.ts): add it, then run `supatype functions deploy gone`',
      '  schedules.c → "empty" (no functions/empty/index.ts or functions/empty.ts): add it, then run `supatype functions deploy empty`',
    ])
  })

  it("accepts a function saved as <name>.ts, which the server serves", () => {
    const { cwd, dirs } = project()
    mkdirSync(join(cwd, "functions"), { recursive: true })
    writeFileSync(join(cwd, "functions", "nightly.ts"), "export default () => new Response(null, { status: 204 })\n")
    expect(validateScheduleFunctions(config({ a: { function: "nightly", every: "1h" } }), dirs, cwd)).toEqual([])
  })

  it("does not take a hook of that name for the function", () => {
    const { cwd, dirs } = project()
    mkdirSync(join(cwd, "hooks", "nightly"), { recursive: true })
    writeFileSync(join(cwd, "hooks", "nightly", "index.ts"), "export default () => {}\n")
    expect(validateScheduleFunctions(config({ a: { function: "nightly", every: "1h" } }), dirs, cwd)).toHaveLength(1)
  })

  it("finds a function in the legacy functions folder too", () => {
    const { cwd, dirs } = project()
    mkdirSync(join(cwd, "supatype", "functions", "nightly"), { recursive: true })
    writeFileSync(join(cwd, "supatype", "functions", "nightly", "index.ts"), "export default () => {}\n")
    expect(validateScheduleFunctions(config({ a: { function: "nightly", every: "1h" } }), dirs, cwd)).toEqual([])
  })

  it("is empty for a config with no jobs", () => {
    const { cwd, dirs } = project()
    expect(validateScheduleFunctions(config(), dirs, cwd)).toEqual([])
  })
})
