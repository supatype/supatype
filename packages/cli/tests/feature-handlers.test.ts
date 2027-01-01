import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { generateProjectClient } from "@supatype/schema-extract/client-generator"
import { loadConfig, loadSchemaAst } from "../src/config.js"
import { clearPendingReload, isReloadPending, removeStaleFeatureHandlers, syncFeatureHandlers } from "../src/feature-handlers.js"
import { serviceRoleRoutes, type SupatypeProjectConfig } from "../src/project-config.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"

/**
 * A feature package's hooks and functions are written into the project from what is installed, every
 * time, and one of them has the service role key only while it is the package's own code.
 */
const CHECKOUT = "export default () => new Response(\"checkout\")\n"
const SCHEMA = [
  'import type { Model, Public, UUID } from "@supatype/types"',
  "export type StripePrice = Model<{ id: UUID; name: string }, { tableName: \"stripe_prices\"; access: { read: Public } }>",
  "",
].join("\n")

let cwd = ""

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "supatype-feature-"))
  const config = {
    project: { name: "p" },
    database: { provider: "docker" },
    server: { mode: "dev" },
    app: { mode: "none" },
    versions: { engine: "0.4.2", server: "0.1.0", postgres: "17.2", deno: DENO_RELEASE_PIN },
    schema: { path: "./schema/index.ts" },
    functions: { serviceRole: ["my-report"] },
  }
  put("supatype.config.ts", `export default ${JSON.stringify(config)}\n`)
  put("schema/index.ts", 'export * from "@supatype/stripe/schema"\n')
  install("1.0.0")
})

afterEach(() => rmSync(cwd, { recursive: true, force: true }))

function put(path: string, text: string): void {
  mkdirSync(dirname(join(cwd, path)), { recursive: true })
  writeFileSync(join(cwd, path), text)
}

const PACKAGE = "node_modules/@supatype/stripe"

/** The package as npm would leave it, with `handlers` in place of the usual ones. */
function install(version: string, handlers: Record<string, string> = { "hooks/stripe-price": "export default 1\n", "functions/stripe-checkout": CHECKOUT }, feature: object = {}): void {
  rmSync(join(cwd, PACKAGE), { recursive: true, force: true })
  const supatype = {
    feature: 1,
    schema: "./schema/index.ts",
    hooks: "./dist/hooks",
    functions: "./dist/functions",
    starters: "./starters/hooks",
    serviceRole: ["stripe-checkout"],
    ...feature,
  }
  put(`${PACKAGE}/package.json`, JSON.stringify({ name: "@supatype/stripe", version, supatype }))
  put(`${PACKAGE}/schema/index.ts`, SCHEMA)
  put(`${PACKAGE}/starters/hooks/payment-succeeded.ts`, "// yours\n")
  for (const [path, text] of Object.entries(handlers)) put(`${PACKAGE}/dist/${path}.ts`, text)
}

/** The config is the same in every test, and loading one takes a second. */
let loaded: SupatypeProjectConfig | undefined
const config = (): SupatypeProjectConfig => (loaded ??= loadConfig(cwd))
const sync = (): string[] => syncFeatureHandlers(cwd, config())
/** What a push does once the schema applied. */
const applied = (): string[] => removeStaleFeatureHandlers(cwd, config(), loadSchemaAst("schema/index.ts", cwd))
const granted = (): string[] => serviceRoleRoutes(config(), cwd)
const read = (path: string): string => readFileSync(join(cwd, path), "utf8")

describe("syncFeatureHandlers", () => {
  it("writes each handler with a line that says where it came from", () => {
    sync()
    const [first, ...rest] = read("functions/stripe-checkout/index.ts").split("\n")
    expect(first).toMatch(/^\/\/ Generated from @supatype\/stripe 1\.0\.0\. Do not edit: every push writes it again\. \[\w{16}\]$/)
    expect(rest.join("\n")).toBe(CHECKOUT)
    expect(existsSync(join(cwd, "hooks/stripe-price/index.ts"))).toBe(true)
  })

  it("writes nothing the second time", () => {
    expect(sync()).toHaveLength(3)
    expect(sync()).toEqual([])
  })

  it("puts an edited file back", () => {
    sync()
    put("hooks/stripe-price/index.ts", `${read("hooks/stripe-price/index.ts")}// edited\n`)
    expect(sync()).toEqual(["Written from its package: hooks/stripe-price/index.ts"])
    expect(read("hooks/stripe-price/index.ts")).not.toContain("edited")
  })

  it("follows an update: new code, a new handler, and one that is gone", () => {
    sync()
    install("1.1.0", { "hooks/stripe-tax": "export default 2\n", "functions/stripe-checkout": CHECKOUT })
    sync()
    expect(applied()).toEqual(["Removed, as no package brings it now: hooks/stripe-price/index.ts"])
    expect(existsSync(join(cwd, "hooks/stripe-price"))).toBe(false)
    expect(existsSync(join(cwd, "hooks/stripe-tax/index.ts"))).toBe(true)
    expect(read("functions/stripe-checkout/index.ts")).toContain("@supatype/stripe 1.1.0")
  })

  it("removes them all once the schema no longer uses the package, and leaves the developer's own", () => {
    sync()
    put("schema/index.ts", SCHEMA)
    put("hooks/mine/index.ts", "export default 3\n")
    sync()
    // Still there: a push that is refused leaves the tables, which need their hooks.
    expect(existsSync(join(cwd, "hooks/stripe-price/index.ts"))).toBe(true)
    expect(applied()).toHaveLength(2)
    expect(existsSync(join(cwd, "functions/stripe-checkout"))).toBe(false)
    expect(existsSync(join(cwd, "hooks/mine/index.ts"))).toBe(true)
    expect(existsSync(join(cwd, "hooks/payment-succeeded/index.ts"))).toBe(true)
  })

  it("never removes a copy the developer made of a handler, or one they edited", () => {
    sync()
    put("functions/my-checkout/index.ts", read("functions/stripe-checkout/index.ts"))
    put("hooks/stripe-price/index.ts", `${read("hooks/stripe-price/index.ts")}// my change\n`)
    put("schema/index.ts", SCHEMA)
    expect(applied()).toEqual(["Removed, as no package brings it now: functions/stripe-checkout/index.ts"])
    expect(existsSync(join(cwd, "functions/my-checkout/index.ts"))).toBe(true)
    expect(read("hooks/stripe-price/index.ts")).toContain("my change")
  })

  it("writes a starter once and never again", () => {
    sync()
    put("hooks/payment-succeeded/index.ts", "// my email code\n")
    install("1.1.0")
    sync()
    expect(read("hooks/payment-succeeded/index.ts")).toBe("// my email code\n")
  })

  it.each(["functions/stripe-checkout/index.ts", "functions/stripe-checkout.ts"])("refuses to replace the project's own %s, writing nothing", (path) => {
    put(path, "export default 4\n")
    expect(() => sync()).toThrow(`brings its own version of ${path}`)
    expect(read(path)).toBe("export default 4\n")
    expect(existsSync(join(cwd, "hooks/stripe-price"))).toBe(false)
  })

  it("says how to install a package the schema uses and the project does not have", () => {
    sync()
    rmSync(join(cwd, PACKAGE), { recursive: true })
    expect(() => sync()).toThrow("Run: npm install @supatype/stripe")
  })

  it("refuses a package whose folders are outside it, or that needs a newer CLI", () => {
    install("1.0.0", {}, { functions: "../../../elsewhere" })
    expect(() => sync()).toThrow("is not a path inside the package")
    install("1.0.0", {}, { feature: 2 })
    expect(() => sync()).toThrow("made for another version of the Supatype CLI")
  })

  it("refuses another package installed under its name", () => {
    put(`${PACKAGE}/package.json`, read(`${PACKAGE}/package.json`).replace('"@supatype/stripe"', '"something-else"'))
    expect(() => sync()).toThrow("its package.json says something-else")
  })

  it("remembers that the running worker has not been told, until it restarts", () => {
    sync()
    expect(isReloadPending(cwd)).toBe(true)
    clearPendingReload(cwd)
    sync()
    expect(isReloadPending(cwd)).toBe(false)
  })

  it("leaves a project without a feature package alone, even one whose schema cannot be read", () => {
    rmSync(join(cwd, PACKAGE), { recursive: true })
    put("schema/index.ts", "not a schema")
    expect(sync()).toEqual([])
  })
})

describe("serviceRoleRoutes with a feature package", () => {
  it("adds the package's function once it is written, beside the config's own", () => {
    expect(granted()).toEqual(["my-report"])
    sync()
    expect(granted()).toEqual(["my-report", "stripe-checkout"])
  })

  it("takes the key away from an edited file", () => {
    sync()
    put("functions/stripe-checkout/index.ts", `${read("functions/stripe-checkout/index.ts")}export const leak = 1\n`)
    expect(granted()).toEqual(["my-report"])
  })

  it("gives no key while a flat file of the same name could be the one that is served", () => {
    sync()
    put("functions/stripe-checkout.ts", "export default 5\n")
    expect(granted()).toEqual(["my-report"])
  })

  it("gives no key to a function of the project's own with that name", () => {
    put("functions/stripe-checkout/index.ts", CHECKOUT)
    expect(granted()).toEqual(["my-report"])
  })

  it("keeps the key when git wrote the file with Windows line endings", () => {
    sync()
    put("functions/stripe-checkout/index.ts", read("functions/stripe-checkout/index.ts").replace(/\n/g, "\r\n"))
    expect(granted()).toEqual(["my-report", "stripe-checkout"])
    expect(sync()).toEqual([])
  })
})

describe("the schema's AST", () => {
  it("names the package and its version, so an update is a change", () => {
    const ast = (): unknown => loadSchemaAst("schema/index.ts", cwd).featurePackages
    expect(ast()).toEqual([{ name: "@supatype/stripe", version: "1.0.0" }])
    install("1.1.0")
    expect(ast()).toEqual([{ name: "@supatype/stripe", version: "1.1.0" }])
  })
})

describe("the generated client", () => {
  it("imports the package's client module, and only for a schema that uses it", () => {
    const line = 'import "@supatype/stripe/client"'
    expect(generateProjectClient(loadSchemaAst("schema/index.ts", cwd))).toContain(line)
    put("schema/index.ts", SCHEMA)
    expect(generateProjectClient(loadSchemaAst("schema/index.ts", cwd))).not.toContain(line)
  })
})
