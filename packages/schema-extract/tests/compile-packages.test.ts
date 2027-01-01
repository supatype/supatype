import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { isJsonObject } from "@supatype/shared"
import { answerRequest, compileSchema } from "../src/compile.js"
import type { CompileOutcome, SentFile } from "../src/compile-request.js"
import { readFeaturePackage } from "../src/feature-packages.js"
import { hooksModuleSource } from "../src/hooks-generator.js"

const PACKAGE_SCHEMA = `
import type { Model, Public, UUID } from "@supatype/types"
export type Price = Model<{ id: UUID; label: string }, {
  tableName: "stripe_prices"
  access: { read: Public }
  hooks: { beforeChange: "stripe-price" }
}>
`

const OWN_MODEL = `
import type { Model, Public, RelatedTo, UUID } from "@supatype/types"
import type { Price } from "@supatype/stripe/schema"
export type Course = Model<{ id: UUID; price: RelatedTo<Price> }, { tableName: "courses"; access: { read: Public } }>
`

const USES_PACKAGE = `export * from "@supatype/stripe/schema"\n${OWN_MODEL}`

const DEFINITIONS = { stripe: { name: "stripe", connection: { obtain: "pasted" } } }

const FEATURE = {
  feature: 1,
  schema: "./schema/index.ts",
  hooks: "./dist/hooks",
  functions: "./dist/functions",
  starters: "./starters/hooks",
  serviceRole: ["stripe-checkout"],
}

const FILES: Record<string, string> = {
  "schema/index.ts": PACKAGE_SCHEMA,
  "dist/hooks/stripe-price.ts": 'import { hooks } from "../_supatype/hooks.ts"\nexport default hooks\n',
  "dist/functions/stripe-checkout.ts": "export default 'checkout'\n",
  "starters/hooks/payment-succeeded.ts": 'import { hooks } from "../_supatype/hooks.ts"\nexport default hooks\n',
  "dist/integrations.json": JSON.stringify(DEFINITIONS),
}

const made: string[] = []

/** A folder with a small feature package in its `node_modules`, as the image has one beside the compiler. */
function installed(feature: object): string {
  const dir = mkdtempSync(join(tmpdir(), "compile-packages-"))
  made.push(dir)
  const root = join(dir, "node_modules", "@supatype", "stripe")
  const manifest = JSON.stringify({ name: "@supatype/stripe", version: "9.8.7", supatype: feature })
  for (const [path, content] of Object.entries({ ...FILES, "package.json": manifest })) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return dir
}

let carrying = ""
let bare = ""

beforeAll(() => {
  carrying = installed({ ...FEATURE, integrations: "./dist/integrations.json" })
  bare = mkdtempSync(join(tmpdir(), "compile-bare-"))
  made.push(bare)
})

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

const entry = (content: string): SentFile => ({ path: "schema/index.ts", content })

function compile(files: SentFile[], installedAt = carrying): CompileOutcome {
  return compileSchema({ entry: "schema/index.ts", files }, { installedAt })
}

function accepted(outcome: CompileOutcome): Extract<CompileOutcome, { ok: true }> {
  if (!outcome.ok) throw new Error(outcome.message)
  return outcome
}

function message(outcome: CompileOutcome): string {
  if (outcome.ok) throw new Error("expected a refusal")
  return outcome.message
}

describe("schema compile: a feature package the compiler carries", () => {
  it("answers with the package's models and everything it brings", () => {
    const outcome = accepted(compile([entry(USES_PACKAGE)]))
    expect(outcome.hookDeploy.handlerNames).toEqual(["stripe-price"])
    expect(JSON.stringify(outcome.ast)).toContain("stripe_prices")
    expect(isJsonObject(outcome.ast) ? outcome.ast["featurePackages"] : undefined).toEqual([{ name: "@supatype/stripe", version: "9.8.7" }])
    expect(outcome.packages).toEqual([
      {
        name: "@supatype/stripe",
        version: "9.8.7",
        hooks: { "stripe-price": 'import { hooks } from "./_supatype-hooks.ts"\nexport default hooks\n' },
        functions: { "stripe-checkout": "export default 'checkout'\n" },
        starters: { "payment-succeeded": 'import { hooks } from "./_supatype-hooks.ts"\nexport default hooks\n' },
        serviceRole: ["stripe-checkout"],
        integrations: DEFINITIONS,
      },
    ])
  })

  it("sends the hooks module the handlers import, written for this schema", () => {
    const outcome = accepted(compile([entry(USES_PACKAGE)]))
    expect(outcome.hooksAdapter).toBe(hooksModuleSource(outcome.ast))
    expect(outcome.hooksAdapter).toContain("stripe_prices")
  })

  it("names only sent files as reached", () => {
    expect(accepted(compile([entry(USES_PACKAGE)])).reachedFiles).toEqual(["schema/index.ts"])
  })

  it.each([
    `export * from "@supatype/stripe/schema"`,
    `export type { Price } from "@supatype/stripe/schema"`,
    `import "@supatype/stripe/schema"`,
    `import * as stripe from "@supatype/stripe/schema"\nexport type Again = stripe.Price`,
  ])("takes it as %s", (line) => {
    expect(accepted(compile([entry(`${line}\n${OWN_MODEL}`)])).packages).toHaveLength(1)
  })

  it.each([
    `export type Again = import("@supatype/stripe/schema").Price`,
    `import stripe = require("@supatype/stripe/schema")`,
    `export * from "@supatype/stripe"`,
  ])("refuses %s, which the CLI does not follow", (line) => {
    expect(message(compile([entry(`${line}\n${OWN_MODEL}`)]))).toContain("may import only its own files and @supatype/types")
  })

  it("passes the folder on from a request", () => {
    const outcome = answerRequest({ entry: "schema/index.ts", files: [entry(USES_PACKAGE)] }, { installedAt: carrying })
    expect(outcome.ok).toBe(true)
  })

  it("has no definitions to send for a package built before it shipped them", () => {
    const outcome = accepted(compile([entry(USES_PACKAGE)], installed(FEATURE)))
    expect(outcome.packages?.[0]?.integrations).toEqual({})
  })

  it("says nothing of packages for a schema that uses none", () => {
    const own = `import type { Model, Public, UUID } from "@supatype/types"
export type Post = Model<{ id: UUID }, { tableName: "posts"; access: { read: Public } }>`
    const outcome = accepted(compile([entry(own)]))
    expect(outcome).not.toHaveProperty("packages")
    expect(outcome).not.toHaveProperty("hooksAdapter")
    expect(outcome.ast).not.toHaveProperty("featurePackages")
  })
})

describe("schema compile: what a feature package does not open up", () => {
  it("refuses the package when the compiler does not carry it", () => {
    expect(message(compile([entry(USES_PACKAGE)], bare))).toContain("this compiler does not carry @supatype/stripe")
  })

  it.each(["node_modules/@supatype/stripe/schema/index.ts", "schema/node_modules/x.ts", "a/../node_modules/x.ts"])(
    "refuses a sent file at %s",
    (path) => {
      const outcome = compile([entry(USES_PACKAGE), { path, content: PACKAGE_SCHEMA }])
      expect(message(outcome)).toContain("a node_modules folder is for installed packages")
    },
  )

  it("does not give out another file of the package", () => {
    const schema = `export * from "../node_modules/@supatype/stripe/dist/hooks/stripe-price.ts"\n${USES_PACKAGE}`
    expect(message(compile([entry(schema)]))).toContain("among the files sent")
  })

  it("does not let a SQL tool read the package", () => {
    const schema = `${USES_PACKAGE}
import type { LoggedIn, McpTool } from "@supatype/types"
export type Peek = McpTool<{
  name: "peek"
  description: "Reads a file"
  input: {}
  access: LoggedIn
  readOnly: true
  sqlFile: "node_modules/@supatype/stripe/schema/index.ts"
}>
`
    expect(message(compile([entry(schema)]))).toContain("no file")
  })

  it("refuses a definitions file outside the package", () => {
    const dir = installed({ ...FEATURE, integrations: "../../x.json" })
    const root = join(dir, "node_modules", "@supatype", "stripe")
    expect(() => readFeaturePackage(root)).toThrow("supatype.integrations in its package.json is not a path inside the package")
  })
})
