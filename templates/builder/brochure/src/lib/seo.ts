/**
 * What search engines and link previews are told. Every full address is built from the site's own
 * (`PUBLIC_SITE_URL`); without one, none is written rather than a guess.
 */
export interface PageMeta {
  title: string
  description: string | null
  /** From the site's root, such as `/about/`. */
  path: string
  /** The full address of the picture to show with a shared link. */
  image: string | null
}

export function canonicalOf(siteUrl: string, path: string): string | null {
  if (siteUrl === "") return null
  if (!/^https?:\/\//.test(siteUrl)) throw new Error(`PUBLIC_SITE_URL must start with http:// or https://, not "${siteUrl}"`)
  return new URL(path, siteUrl).href
}

/** The attributes of each social `<meta>` tag. */
export function socialTags({ title, description, path, image }: PageMeta, siteUrl: string): Record<string, string>[] {
  const url = canonicalOf(siteUrl, path)
  const properties: [string, string | null][] = [
    ["og:type", "website"],
    ["og:title", title],
    ["og:description", description],
    ["og:url", url],
    ["og:image", image],
  ]
  return [
    ...properties.flatMap(([property, content]) => (content === null ? [] : [{ property, content }])),
    { name: "twitter:card", content: image === null ? "summary" : "summary_large_image" },
  ]
}

const xmlText = (value: string): string => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

export function sitemapXml(paths: string[], siteUrl: string): string {
  const urls = paths.flatMap((path) => {
    const url = canonicalOf(siteUrl, path)
    return url === null ? [] : [`  <url><loc>${xmlText(url)}</loc></url>`]
  })
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, "</urlset>"]
  return `${lines.join("\n")}\n`
}

export function robotsTxt(siteUrl: string): string {
  const sitemap = canonicalOf(siteUrl, "/sitemap.xml")
  return `User-agent: *\nAllow: /\n${sitemap === null ? "" : `Sitemap: ${sitemap}\n`}`
}
