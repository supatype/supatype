import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import { beforeAll, describe, expect, it } from "vitest"
import { SAVED_EVENTS, stripe } from "../src/index.js"
import { record } from "../src/shared/values.js"

const root = fileURLToPath(new URL("..", import.meta.url))
const source = (path: string): string => readFileSync(`${root}/${path}`, "utf8")
const imports = (path: string): string[] =>
  ts.preProcessFile(source(path), true, true).importedFiles.map((file) => file.fileName)

describe("what the platform reads", () => {
  beforeAll(() => {
    execFileSync(process.execPath, [`${root}/scripts/build.mjs`], { stdio: "pipe" })
  }, 60_000)

  it("is named in package.json", () => {
    expect(record(JSON.parse(source("package.json")))["supatype"]).toEqual({
      feature: 1,
      schema: "./schema/index.ts",
      hooks: "./dist/hooks",
      functions: "./dist/functions",
      starters: "./starters/hooks",
      serviceRole: ["stripe-checkout", "stripe-portal"],
      integrations: "./dist/integrations.json",
    })
  })

  it("ships the definition compiled as a push sends it", () => {
    const compiled = record(record(JSON.parse(source("dist/integrations.json")))["stripe"])
    expect(compiled["name"]).toBe("stripe")
    // A push sends durations as seconds and secrets by name, which the written definition does not.
    expect(record(record(compiled["connection"])["catchUp"])["everySeconds"]).toBe(86_400)
    expect(record(record(compiled["events"])["signature"])["secret"]).toEqual({ env: ["STRIPE_WEBHOOK_SECRET"] })
    expect(record(record(compiled["events"])["handlers"])["invoice.paid"]).toBe("stripe-event")
  })

  it.each([
    ["hooks", ["stripe-catch-up.ts", "stripe-discount.ts", "stripe-event.ts", "stripe-price.ts", "stripe-product.ts", "stripe-setup.ts"]],
    ["functions", ["stripe-checkout.ts", "stripe-portal.ts"]],
  ])("ships each of the %s as one module that imports only the project's adapter", (kind, files) => {
    expect(readdirSync(`${root}/dist/${kind}`)).toEqual(files)
    for (const file of files) {
      const path = `dist/${kind}/${file}`
      expect(source(path).startsWith("// @ts-nocheck\n")).toBe(true)
      expect(imports(path).filter((name) => name !== "../_supatype/hooks.ts")).toEqual([])
      expect(source(path)).toMatch(/export \{[^}]*as default|export default/)
    }
  })

  it("has a schema that imports only the types", () => {
    expect(imports("schema/index.ts")).toEqual(["@supatype/types"])
  })

  it("has a starter that reaches only the adapter", () => {
    expect(existsSync(`${root}/starters/hooks/payment-succeeded.ts`)).toBe(true)
    expect(imports("starters/hooks/payment-succeeded.ts")).toEqual(["../_supatype/hooks.ts"])
  })
})

describe("the integration definition", () => {
  it("sends the saved types to the saver and the rest where the project says", () => {
    const events = stripe({ handlers: { "invoice.payment_failed": "email-about-card" } }).events
    expect(events?.handlers).toEqual({
      ...Object.fromEntries(SAVED_EVENTS.map((type) => [type, "stripe-event"])),
      "invoice.payment_failed": "email-about-card",
    })
    expect(stripe().name).toBe("stripe")
    expect(JSON.stringify(stripe())).toContain("STRIPE_WEBHOOK_SECRET")
  })

  it("refuses a handler for a type that is already saved, in types and at run time", () => {
    // @ts-expect-error a saved type cannot be given a handler
    expect(() => stripe({ handlers: { "invoice.paid": "mine" } })).toThrow("Put a hook on the table")
  })
})
