/**
 * What the brochure template tells search engines and link previews: canonical address, social tags,
 * sitemap and robots file, and where it puts each page.
 */
import { beforeAll, describe, expect, it } from "vitest"
import { loadTemplateModule } from "./support/builder-templates.js"

interface Seo {
  canonicalOf(siteUrl: string, path: string): string | null
  socialTags(page: { title: string; description: string | null; path: string; image: string | null }, siteUrl: string): Record<string, string>[]
  sitemapXml(paths: string[], siteUrl: string): string
  robotsTxt(siteUrl: string): string
}

const SITE = "https://shop.example"
let seo: Seo

function assertSeo(loaded: unknown): asserts loaded is Seo {
  const names = ["canonicalOf", "socialTags", "sitemapXml", "robotsTxt"]
  if (typeof loaded !== "object" || loaded === null || !names.every((name) => name in loaded)) throw new Error("seo.ts lacks a function the test calls")
}

interface Paths {
  withPaths(pages: { slug: string }[]): { slug: string; path: string }[]
}

function assertPaths(loaded: unknown): asserts loaded is Paths {
  if (typeof loaded !== "object" || loaded === null || !("withPaths" in loaded)) throw new Error("paths.ts lacks a function the test calls")
}

beforeAll(async () => {
  const loaded = await loadTemplateModule("brochure", "src/lib/seo.ts")
  assertSeo(loaded)
  seo = loaded
})

const about = { title: "About", description: "Who we are", path: "/about/", image: null }

/** The tags by the property or name each one sets. */
function tags(page: Parameters<Seo["socialTags"]>[0], siteUrl: string): Map<string, string> {
  return new Map(seo.socialTags(page, siteUrl).map((tag) => [tag["property"] ?? tag["name"] ?? "", tag["content"] ?? ""]))
}

describe("brochure addresses", () => {
  it("puts the first page of the menu at the front, whatever it is called", async () => {
    const loaded = await loadTemplateModule("brochure", "src/lib/paths.ts")
    assertPaths(loaded)
    const { withPaths } = loaded
    expect(withPaths([{ slug: "early-loaf-bakery" }, { slug: "about" }]).map((page) => page.path)).toEqual(["/", "/about/"])
    expect(withPaths([])).toEqual([])
  })
})

describe("brochure search and share tags", () => {
  it("makes the canonical address from the site's address, and none without one", () => {
    expect(seo.canonicalOf(SITE, "/about/")).toBe(`${SITE}/about/`)
    expect(seo.canonicalOf(`${SITE}/`, "/")).toBe(`${SITE}/`)
    expect(seo.canonicalOf("", "/about/")).toBeNull()
    expect(() => seo.canonicalOf("shop.example", "/")).toThrow("PUBLIC_SITE_URL")
  })

  it("describes each page to link previews", () => {
    expect(Object.fromEntries(tags(about, SITE))).toEqual({
      "og:type": "website",
      "og:title": "About",
      "og:description": "Who we are",
      "og:url": `${SITE}/about/`,
      "twitter:card": "summary",
    })
  })

  it("shows a large card when the page has a picture, and invents no address", () => {
    const shared = tags({ ...about, description: null, image: "https://files.example/a.png" }, "")
    expect(shared.get("og:image")).toBe("https://files.example/a.png")
    expect(shared.get("twitter:card")).toBe("summary_large_image")
    expect(shared.has("og:url")).toBe(false)
    expect(shared.has("og:description")).toBe(false)
  })

  it("lists every page in the sitemap, escaped", () => {
    const xml = seo.sitemapXml(["/", "/a&b/"], SITE)
    expect(xml).toContain(`<loc>${SITE}/</loc>`)
    expect(xml).toContain(`<loc>${SITE}/a&amp;b/</loc>`)
    expect(seo.sitemapXml(["/"], "")).not.toContain("<loc>")
  })

  it("points robots at the sitemap when the site has an address", () => {
    expect(seo.robotsTxt(SITE)).toBe(`User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`)
    expect(seo.robotsTxt("")).toBe("User-agent: *\nAllow: /\n")
  })
})
