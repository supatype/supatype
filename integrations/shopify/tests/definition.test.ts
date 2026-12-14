import { readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { assertSourcesValid } from "../../../packages/cli/src/integrations/check.js"
import { compileIntegrations } from "../../../packages/cli/src/integrations/compile.js"
import { manifestMaps } from "../../../packages/schema-extract/src/manifest-maps.js"
import { extractSchemaAstFromTypes } from "../../../packages/schema-extract/src/type-extractor.js"
import definition from "../index.js"

const schemaDir = join(dirname(fileURLToPath(import.meta.url)), "..", "schema")

const MODEL_FILES = [
  "collections.ts",
  "customers.ts",
  "fulfillments.ts",
  "order-line-items.ts",
  "orders.ts",
  "product-images.ts",
  "product-options.ts",
  "products.ts",
  "variants.ts",
]

const source = (file: string): string => readFileSync(join(schemaDir, file), "utf8")

/** What the CLI reads: the module's default export as JSON. */
function asLoaded(): unknown {
  return JSON.parse(JSON.stringify(definition)) as unknown
}

describe("the shopify example definition", () => {
  it("compiles cleanly", () => {
    const map = compileIntegrations([asLoaded()])
    expect(Object.keys(map)).toEqual(["shopify"])
  })

  it("verifies webhooks over the raw body and reads the shop from the unsigned header", () => {
    const events = compileIntegrations([asLoaded()])["shopify"]?.events
    expect(events?.signature).toMatchObject({ style: "hmac-base64", header: "X-Shopify-Hmac-Sha256" })
    expect(events?.id).toEqual({ header: "X-Shopify-Webhook-Id" })
    expect(events?.tenant).toEqual({ header: "X-Shopify-Shop-Domain", unsigned: true })
  })

  it("signs in from a session token and keeps secrets out of the compiled JSON", () => {
    const spec = compileIntegrations([asLoaded()])["shopify"]
    expect(spec?.signIn?.tenant).toBe("dest|host")
    expect(spec?.connection?.obtain).toBe("token-exchange")
    expect(JSON.stringify(spec)).not.toContain("env(")
  })

  it("reads the numeric shop id after sign-in, under the same base URL and API version", () => {
    const connection = compileIntegrations([asLoaded()])["shopify"]?.connection
    expect(connection?.session).toEqual({
      request: { method: "POST", path: "/graphql.json", body: { query: "{ shop { id } }" } },
      claims: { "app_metadata.shop_id": "data.shop.id|tail" },
    })
    expect(connection?.baseUrl).toBe("https://{tenant}/admin/api/2026-10")
  })

  it("renews with the stored renewal key, never the access key", () => {
    const renew = compileIntegrations([asLoaded()])["shopify"]?.connection?.renew
    expect(renew?.form["refresh_token"]).toBe("{renewalKey}")
  })

  it("swaps an old token that never expires for an expiring one, sending the stored key as the subject", () => {
    const swap = compileIntegrations([asLoaded()])["shopify"]?.connection?.swap
    expect(swap?.form["subject_token"]).toBe("{key}")
    expect(swap?.form["subject_token_type"]).toBe("urn:shopify:params:oauth:token-type:offline-access-token")
    expect(swap?.form["expiring"]).toBe("1")
  })

  it("maps the three privacy topics to erasure", () => {
    const erasure = compileIntegrations([asLoaded()])["shopify"]?.erasure
    expect(erasure).toEqual({
      "customers/redact": {
        eraseSubject: "customer.id",
        eraseSubjectFallback: "customer.email",
        tenant: { body: "shop_domain" },
        requires: ["customer"],
      },
      "shop/redact": { eraseTenant: true, tenant: { body: "shop_domain" }, forbids: ["customer"] },
      "app/uninstalled": { removeConnection: true, tenant: { body: "myshopify_domain" }, forbids: ["customer", "shop_domain"] },
    })
  })

  it("reads the shop from the signed body of every privacy topic, so the unsigned header is never trusted for them", () => {
    const rules = compileIntegrations([asLoaded()])["shopify"]?.erasure ?? {}
    for (const [topic, rule] of Object.entries(rules)) expect(rule.tenant?.body, topic).toBeDefined()
  })

  it("erases a customer by email when the redact body carries no id, on the models that hold the email", () => {
    const ast = extractSchemaAstFromTypes(join(schemaDir, "index.ts"), join(schemaDir, ".."))
    const { erasure } = manifestMaps(ast, {}, compileIntegrations([asLoaded()]))
    expect(erasure["shopify_customers"]?.subjectFallback).toBe("email")
    expect(erasure["shopify_orders"]?.subjectFallback).toBe("email")
    expect(Object.keys(erasure).filter((table) => erasure[table]?.subjectFallback !== undefined).sort()).toEqual(["shopify_customers", "shopify_orders"])
  })

  it("declares the unique index and a refetch on every synced model", () => {
    const files = readdirSync(schemaDir).filter((file) => file !== "index.ts")
    expect(files.sort()).toEqual(MODEL_FILES)
    for (const file of files) {
      const text = readFileSync(join(schemaDir, file), "utf8")
      expect(text, file).toContain('fields: ["shop", "legacy_id"]; unique: true')
      expect(text, file).toContain("refetch:")
    }
  })

  it("extracts every model and passes the push checks", () => {
    const ast = extractSchemaAstFromTypes(join(schemaDir, "index.ts"), join(schemaDir, ".."))
    const integrations = compileIntegrations([asLoaded()])
    const { sources } = manifestMaps(ast, {}, integrations)
    expect(Object.keys(sources).sort()).toEqual([
      "shopify_collections",
      "shopify_customers",
      "shopify_fulfillments",
      "shopify_order_line_items",
      "shopify_orders",
      "shopify_product_images",
      "shopify_product_options",
      "shopify_product_variants",
      "shopify_products",
    ])
    expect(() => assertSourcesValid(sources, integrations, ast)).not.toThrow()
  })

  it("stamps the numeric shop id on products and orders from the session lookup", () => {
    const ast = extractSchemaAstFromTypes(join(schemaDir, "index.ts"), join(schemaDir, ".."))
    const { sources } = manifestMaps(ast, {}, compileIntegrations([asLoaded()]))
    for (const table of ["shopify_products", "shopify_orders"]) {
      expect(sources[table]?.columns.fromSession, table).toEqual({ shop_id: "shop_id" })
    }
    for (const file of ["products.ts", "orders.ts"]) expect(source(file), file).toContain("shop_id: Optional<BigInt>")
  })

  it("exports every model file from the schema index", () => {
    const index = readFileSync(join(schemaDir, "index.ts"), "utf8")
    for (const file of MODEL_FILES) expect(index, file).toContain(`"./${file.replace(".ts", ".js")}"`)
  })

  it("listens to the collection and fulfillment topics, and to no delete topic Shopify does not send", () => {
    expect(source("collections.ts")).toContain('save: ["collections/create", "collections/update"]')
    expect(source("collections.ts")).toContain('remove: ["collections/delete"]')
    expect(source("fulfillments.ts")).toContain('save: ["fulfillments/create", "fulfillments/update"]')
    expect(source("fulfillments.ts")).toContain("remove: []")
  })

  it("fills options and line items as children of their parent, and gives each its own refetch by id", () => {
    expect(source("products.ts")).toContain('table: "shopify_product_options"')
    expect(source("orders.ts")).toContain('table: "shopify_order_line_items"')
    expect(source("product-options.ts")).toContain("gid://shopify/ProductOption/{id}")
    expect(source("order-line-items.ts")).toContain("gid://shopify/LineItem/{id}")
  })

  it("reads line items and options from the refetch and first copy answers too, so a listed row has its children", () => {
    const lines = /shopify_order_line_items: \{\s+path: "lineItems.nodes"\s+id: "id\|tail"/g
    const options = /shopify_product_options: \{\s+path: "options"\s+id: "id\|tail"/g
    expect(source("orders.ts").match(lines)).toHaveLength(2)
    expect(source("products.ts").match(options)).toHaveLength(2)
    expect(source("orders.ts").match(/lineItems\(first: 100\) \{ nodes \{ id title sku quantity originalUnitPriceSet \{ shopMoney \{ amount \} \} \} \}/g)).toHaveLength(2)
    expect(source("products.ts").match(/options \{ id name position values \}/g)).toHaveLength(2)
  })

  it("keeps no copy of a fulfillment's destination address", () => {
    expect(source("fulfillments.ts")).not.toMatch(/keep:|raw:/)
  })
})
