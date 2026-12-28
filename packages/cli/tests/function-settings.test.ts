import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { applyManifestMaps, checkDeployMaps } from "@supatype/shared"
import { validateFunctionSettingsFunctions } from "@supatype/schema-extract/function-settings"
import { deployMapsOf, manifestMaps } from "@supatype/schema-extract/manifest-maps"
import { validateProjectConfig, type SupatypeProjectConfig } from "../src/project-config.js"
import { assertPushPreflight } from "../src/commands/push.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"
import { emptyAst } from "./support/schema-ast.js"

/**
 * `functions.settings.<name>.cors`: one function's own CORS, checked when the config is read and
 * carried to the gateway in the manifest's `function_cors`.
 */
const config = (settings?: unknown): SupatypeProjectConfig =>
  validateProjectConfig(
    {
      project: { name: "acme" },
      server: { mode: "standalone" },
      app: { mode: "none" },
      database: { provider: "docker" },
      versions: { postgres: "17.2", deno: DENO_RELEASE_PIN },
      ...(settings !== undefined && { functions: { settings } }),
    },
    "supatype.config.ts",
  )

const AT = "supatype.config.ts: functions.settings.widget"

describe("functions.settings validation", () => {
  it("accepts self, a list of origins, an empty list, * and an entry with no cors", () => {
    const settings = {
      hook: { cors: "self" },
      widget: { cors: { origins: ["https://a.example", "http://localhost:5173/", "*"] } },
      quiet: { cors: { origins: [] } },
      plain: {},
    }
    expect(config(settings).functions?.settings).toEqual(settings)
  })

  it.each([
    ["all", `${AT}.cors must be "self" or { origins:`],
    [["https://a.example"], `${AT}.cors must be "self" or { origins:`],
    [{}, `${AT}.cors must be "self" or { origins:`],
    [{ origins: "*" }, `${AT}.cors must be "self" or { origins:`],
    [{ origins: ["*"], credentials: true }, `${AT}.cors must be "self" or { origins:`],
    [{ origins: ["https://a.example/app"] }, `${AT}.cors.origins must be an array of origins`],
    [{ origins: ["a.example"] }, `${AT}.cors.origins must be an array of origins`],
    [{ origins: ["ftp://a.example"] }, `${AT}.cors.origins must be an array of origins`],
    [{ origins: [7] }, `${AT}.cors.origins must be an array of origins`],
    [{ origins: ["https://*.example.com"] }, "has a wildcard in its host, which never matches"],
  ])("refuses cors %j", (cors, message) => {
    expect(() => config({ widget: { cors } })).toThrow(message)
  })

  it("refuses settings, an entry or a key of the wrong shape, and a name no function can have", () => {
    expect(() => config("self")).toThrow("functions.settings must be an object")
    expect(() => config({ widget: "self" })).toThrow(`${AT} must be an object`)
    expect(() => config({ widget: { verifyJwt: false } })).toThrow(`${AT}.verifyJwt is not a setting (cors)`)
    expect(() => config({ "Send/Email": { cors: "self" } })).toThrow("is not a function name")
  })
})

describe("the manifest's function_cors", () => {
  const settings = {
    hook: { cors: "self" },
    widget: { cors: { origins: ["https://A.example:443/", "https://a.example", "*"] } },
    plain: {},
  }

  it("carries each setting, with origins as a browser sends them", () => {
    const expected = { hook: "self", widget: { origins: ["https://a.example", "*"] } }
    const maps = manifestMaps({ models: [] }, config(settings))
    expect(maps.function_cors).toEqual(expected)
    expect(deployMapsOf(maps).function_cors).toEqual(expected)
  })

  it("is empty with no settings, which removes the key from a manifest that had it", () => {
    const manifest: Record<string, unknown> = { function_cors: { hook: "self" } }
    expect(applyManifestMaps(manifest, { function_cors: manifestMaps({ models: [] }, config()).function_cors })).toBe(true)
    expect("function_cors" in manifest).toBe(false)
  })

  it("is checked by the reader of a deploy body", () => {
    expect(checkDeployMaps({ function_cors: { hook: "self", widget: { origins: [] } } })).toMatchObject({
      function_cors: { hook: "self" },
    })
    for (const bad of [{ hook: "all" }, { hook: { origins: "*" } }, { hook: { origins: [], extra: 1 } }, "self"]) {
      expect(checkDeployMaps({ function_cors: bad })).toEqual({ problem: 'function_cors must be function name to "self" or { origins: [...] }' })
    }
  })
})

describe("a function named in functions.settings", () => {
  let dir = ""
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const project = (): string => {
    dir = mkdtempSync(join(tmpdir(), "fn-settings-"))
    mkdirSync(join(dir, "functions", "widget"), { recursive: true })
    writeFileSync(join(dir, "functions", "widget", "index.ts"), "export default () => new Response()\n")
    return dir
  }

  it("must exist, so a typo does not leave the function on the project's list", () => {
    const cwd = project()
    const found = config({ widget: { cors: "self" }, wigdet: { cors: "self" } })
    expect(validateFunctionSettingsFunctions(found, [join(cwd, "functions")], cwd)).toEqual([
      "  functions.settings.wigdet (no functions/wigdet/index.ts or functions/wigdet.ts)",
    ])
  })

  it("stops a push that names one that does not", () => {
    const cwd = project()
    const fail = (message: string): never => {
      throw new Error(message)
    }
    expect(() => assertPushPreflight(cwd, config({ wigdet: { cors: "self" } }), emptyAst(), fail)).toThrow(
      "`functions.settings` names a function that does not exist.",
    )
  })
})
