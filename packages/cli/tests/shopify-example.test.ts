import { readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..")
const UPSTREAM = join(ROOT, "integrations/shopify")
const EXAMPLE = join(ROOT, "examples/shopify")

const read = (path: string): string => readFileSync(path, "utf8")

describe("the Shopify starter example", () => {
  it("uses the repository's integrations/shopify definition rather than a drifting copy", () => {
    expect(read(join(EXAMPLE, "integrations/shopify/index.ts"))).toBe(read(join(UPSTREAM, "index.ts")))
  })

  it("keeps every synced model from the integration definition in its schema", () => {
    const upstream = readdirSync(join(UPSTREAM, "schema")).sort()
    const example = readdirSync(join(EXAMPLE, "schema")).sort()
    expect(example).toEqual(upstream)
    for (const file of upstream) {
      if (file === "products.ts") continue
      expect(read(join(EXAMPLE, "schema", file)), file).toBe(read(join(UPSTREAM, "schema", file)))
    }
  })

  it("adds only the documented shop scoped read rule to products", () => {
    const upstream = read(join(UPSTREAM, "schema/products.ts"))
    const example = read(join(EXAMPLE, "schema/products.ts"))
    expect(example).toContain('read: All<[LoggedIn, Eq<"shop", Claim<"app_metadata.shop">>]>')
    const normalize = (text: string): string =>
      text
        .replace(/\r\n/g, "\n")
        .replace(/^import type \{[^}]+\} from "@supatype\/types"$/m, 'import type X from "@supatype/types"')
        .replace(/\/\*\*[\s\S]*?\*\/\n(?=export type shopify_product)/, "/* comment */\n")
        .replace(/^    read: .*$/m, "    read: RULE")
    expect(normalize(example)).toBe(normalize(upstream))
  })

  it("wires App Bridge and the Vite API key meta tag into the page before the app loads", () => {
    const html = read(join(EXAMPLE, "index.html"))
    expect(html).toMatch(/<meta name="shopify-api-key" content="%VITE_SHOPIFY_API_KEY%" \/>/)
    expect(html).toContain('https://cdn.shopify.com/shopifycloud/app-bridge.js')
    expect(html).toContain('/supatype-env.js')
    expect(html.indexOf('app-bridge.js')).toBeLessThan(html.indexOf('/src/main.tsx'))
  })
})
