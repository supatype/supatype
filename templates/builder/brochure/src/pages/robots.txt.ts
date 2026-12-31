import type { APIRoute } from "astro"
import { env } from "../lib/env"
import { robotsTxt } from "../lib/seo"

export const GET: APIRoute = () => new Response(robotsTxt(env.siteUrl), { headers: { "content-type": "text/plain" } })
