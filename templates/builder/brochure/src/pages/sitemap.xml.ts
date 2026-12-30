import type { APIRoute } from "astro"
import { env } from "../lib/env"
import { loadSite } from "../lib/pages"
import { sitemapXml } from "../lib/seo"

export const GET: APIRoute = async () => {
  const { pages } = await loadSite()
  return new Response(sitemapXml(pages.map((page) => page.path), env.siteUrl), { headers: { "content-type": "application/xml" } })
}
