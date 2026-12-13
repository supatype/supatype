import { readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { compileIntegrations } from "../../../packages/cli/src/integrations/compile.js"
import definition from "../index.js"

const schemaDir = join(dirname(fileURLToPath(import.meta.url)), "..", "schema")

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

  it("maps the three privacy topics to erasure", () => {
    const erasure = compileIntegrations([asLoaded()])["shopify"]?.erasure
    expect(erasure).toEqual({
      "customers/redact": { eraseSubject: "customer.id" },
      "shop/redact": { eraseTenant: true },
      "app/uninstalled": { removeConnection: true },
    })
  })

  it("declares the unique index and a refetch on every synced model", () => {
    const files = readdirSync(schemaDir).filter((file) => file !== "index.ts")
    expect(files).toHaveLength(4)
    for (const file of files) {
      const text = readFileSync(join(schemaDir, file), "utf8")
      expect(text, file).toContain('fields: ["shop", "legacy_id"]; unique: true')
      expect(text, file).toContain("refetch:")
    }
  })
})
