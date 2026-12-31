import { describe, expect, it } from "vitest"
import { localePrefixText, previewUrlFor } from "../src/lib/preview-url.js"
import { appOrigin, membershipBase } from "../src/lib/membership-url.js"

// Where a record renders, given what the project said and what the deployment already knows.
//
// The origin used to be required of every project. It is a deployment fact in two of the three app
// modes: `static` and `proxy` both serve the project's app at `/` on the same origin as the API, so
// asking for it in config was asking somebody to retype what Studio was handed, and to keep it in
// step by hand when the deployment moved.

const post = { slug: "hello-world", id: "1" }

describe("resolving a preview address", () => {
  it("fills fields from the record in hand, not from the record as loaded", () => {
    // A slug edited in the form previews at the address it now implies. Otherwise the link points
    // at where the post used to be, which 404s for the person you sent it to.
    expect(previewUrlFor({ urlPattern: "/blog/{slug}" }, post, { origin: "https://example.com" })).toBe(
      "https://example.com/blog/hello-world",
    )
  })

  it("escapes what it substitutes", () => {
    expect(previewUrlFor({ urlPattern: "/blog/{slug}" }, { slug: "a b/c?d" }, { origin: "https://x" })).toBe(
      "https://x/blog/a%20b%2Fc%3Fd",
    )
  })

  it("takes a path against the origin the deployment serves the app from", () => {
    expect(previewUrlFor({ urlPattern: "/preview/{slug}" }, post, { origin: "http://localhost:18473" })).toBe(
      "http://localhost:18473/preview/hello-world",
    )
  })

  it("leaves an absolute URL exactly as given", () => {
    // What `app.mode: "none"` needs: the app is somewhere else and no deployment fact can say
    // where, so the origin Studio knows must not be prepended to it.
    expect(
      previewUrlFor({ urlPattern: "https://blog.example.com/p/{slug}" }, post, { origin: "http://localhost" }),
    ).toBe("https://blog.example.com/p/hello-world")
  })

  it("leaves a protocol-relative URL alone too", () => {
    expect(previewUrlFor({ urlPattern: "//cdn.example.com/{slug}" }, post, { origin: "http://localhost" })).toBe(
      "//cdn.example.com/hello-world",
    )
  })

  it("does not double the slash between origin and path", () => {
    expect(previewUrlFor({ urlPattern: "/p/{slug}" }, post, { origin: "https://example.com/" })).toBe(
      "https://example.com/p/hello-world",
    )
  })

  it("joins a pattern that forgot its leading slash", () => {
    expect(previewUrlFor({ urlPattern: "p/{slug}" }, post, { origin: "https://example.com" })).toBe(
      "https://example.com/p/hello-world",
    )
  })

  it("falls back to the bare url when no pattern is stated", () => {
    // The right answer for a single-page preview, where every record renders at one address.
    expect(previewUrlFor({ url: "https://example.com/preview" }, post, { origin: "http://localhost" })).toBe(
      "https://example.com/preview",
    )
  })

  it("says nothing when the project has said nothing", () => {
    // An empty string is what the share control reads as "not configured", which is what makes it
    // name the setting instead of handing over a credential that opens nowhere.
    expect(previewUrlFor({}, post, { origin: "https://example.com" })).toBe("")
  })

  it("returns the path unchanged when there is no origin to resolve against", () => {
    // Cloud. Better a visibly relative address than one confidently pointing at the wrong host.
    expect(previewUrlFor({ urlPattern: "/p/{slug}" }, post)).toBe("/p/hello-world")
  })

  it.each(["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:msgbox(1)"])(
    "refuses the non-http address %s",
    (urlPattern) => {
      expect(previewUrlFor({ urlPattern }, post)).toBe("")
      expect(previewUrlFor({ urlPattern }, post, { origin: "https://example.com" })).toBe("")
    },
  )

  it("refuses a script address that names its own host", () => {
    expect(previewUrlFor({ urlPattern: "javascript://example.test/%0aalert(1)" }, post, { origin: "https://example.com" })).toBe("")
  })
})

describe("the origin a deployment serves the app from", () => {
  it("is the API base, for self-host", () => {
    expect(appOrigin("http://localhost:18473/studio/proxy")).toBe("http://localhost:18473")
  })

  it("is unknown on cloud, which hosts the API but not the project's app", () => {
    // Guessing at the cloud origin would produce a link that looks right and opens nothing.
    expect(appOrigin("https://api.supatype.dev/projects/abc/proxy")).toBeUndefined()
  })

  it("still points membership at the right place, since both read the same URL", () => {
    // The two share the proxy-stripping and disagreed once about cloud. Pinned together so a change
    // to one cannot quietly move the other.
    expect(membershipBase("http://localhost:18473/studio/proxy")).toBe(
      "http://localhost:18473/admin",
    )
    expect(membershipBase("https://api.supatype.dev/projects/abc/proxy")).toBe(
      "https://api.supatype.dev/projects/abc",
    )
  })
})

describe("the language in a preview address", () => {
  const origin = "https://example.com"
  const de = { origin, locale: "de", defaultLocale: "en" }
  const en = { origin, locale: "en", defaultLocale: "en" }

  it("fills {locale} with the language being edited", () => {
    expect(previewUrlFor({ urlPattern: "/{locale}/blog/{slug}" }, post, de)).toBe("https://example.com/de/blog/hello-world")
  })

  it("writes the code for every language under the default rule, and under \"always\"", () => {
    expect(previewUrlFor({ urlPattern: "/{locale}/x" }, post, en)).toBe("https://example.com/en/x")
    expect(previewUrlFor({ urlPattern: "/{locale}/x" }, post, { ...en, localePrefix: "always" })).toBe("https://example.com/en/x")
  })

  it("leaves the default language bare under \"as-needed\" and does not leave a double slash", () => {
    const rule = { localePrefix: "as-needed" } as const
    expect(previewUrlFor({ urlPattern: "/{locale}/blog/{slug}" }, post, { ...en, ...rule })).toBe("https://example.com/blog/hello-world")
    expect(previewUrlFor({ urlPattern: "/{locale}/blog/{slug}" }, post, { ...de, ...rule })).toBe("https://example.com/de/blog/hello-world")
  })

  it("collapses an empty prefix at the end, before a query, and inside an absolute address", () => {
    const rule = { localePrefix: { en: "" } }
    expect(previewUrlFor({ urlPattern: "/{locale}" }, post, { ...en, ...rule })).toBe("https://example.com/")
    expect(previewUrlFor({ urlPattern: "/{locale}?a=1" }, post, { ...en, ...rule })).toBe("https://example.com/?a=1")
    expect(previewUrlFor({ urlPattern: "https://site.test/{locale}/p/{slug}" }, post, { ...en, ...rule })).toBe("https://site.test/p/hello-world")
  })

  it("never turns an empty prefix into a protocol-relative address", () => {
    // `//blog/x` names a host called blog. The slash before an empty prefix goes with it.
    const url = previewUrlFor({ urlPattern: "/{locale}/blog/x" }, post, { ...en, localePrefix: { en: "" } })
    expect(url).toBe("https://example.com/blog/x")
  })

  it("uses a map's text for a language, and the code for one it does not list", () => {
    const localePrefix = { en: "", de: "deutsch" }
    expect(previewUrlFor({ urlPattern: "/{locale}/x" }, post, { ...de, localePrefix })).toBe("https://example.com/deutsch/x")
    expect(previewUrlFor({ urlPattern: "/{locale}/x" }, post, { ...de, locale: "fr", localePrefix })).toBe("https://example.com/fr/x")
  })

  it("lets the language win over a field named locale, and reads the field when no language is known", () => {
    expect(previewUrlFor({ urlPattern: "/{locale}/x" }, { locale: "zz" }, de)).toBe("https://example.com/de/x")
    expect(previewUrlFor({ urlPattern: "/{locale}/x" }, { locale: "zz" }, { origin })).toBe("https://example.com/zz/x")
  })

  it("reads a localised value in the current language", () => {
    const values = { slug: { en: "hello", de: "hallo" } }
    expect(previewUrlFor({ urlPattern: "/blog/{slug}" }, values, de)).toBe("https://example.com/blog/hallo")
  })

  it("falls back to the default language, also for empty text, never writing [object Object]", () => {
    expect(previewUrlFor({ urlPattern: "/blog/{slug}" }, { slug: { en: "hello" } }, de)).toBe("https://example.com/blog/hello")
    expect(previewUrlFor({ urlPattern: "/blog/{slug}" }, { slug: { en: "hello", de: "" } }, de)).toBe("https://example.com/blog/hello")
    expect(previewUrlFor({ urlPattern: "/blog/{slug}" }, { slug: { fr: "salut" } }, de)).toBe("https://example.com/blog/")
    expect(previewUrlFor({ urlPattern: "/blog/{slug}" }, { slug: { en: "a" } }, { origin })).not.toContain("object")
  })

  it("escapes a localised value as it escapes any other", () => {
    expect(previewUrlFor({ urlPattern: "/b/{slug}" }, { slug: { de: "a b" } }, de)).toBe("https://example.com/b/a%20b")
  })

  it("names the prefix text for each rule", () => {
    expect(localePrefixText("de", "en")).toBe("de")
    expect(localePrefixText("en", "en", "as-needed")).toBe("")
    expect(localePrefixText("de", "en", "as-needed")).toBe("de")
    expect(localePrefixText("constructor", "en", {})).toBe("constructor")
  })
})
