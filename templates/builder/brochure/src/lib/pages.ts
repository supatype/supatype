import seed from "../../seed.json"
import { supatype } from "./client"
import { withPaths } from "./paths"

export interface SitePage {
  /** Absent from the sample pages. */
  id?: string
  title: string
  slug: string
  /** Its address on the site. */
  path: string
  description: string | null
  shareImage?: unknown
  body: unknown
}

export interface Site {
  pages: SitePage[]
  /** True when no project is configured and the sample content is shown instead. */
  sample: boolean
}

/**
 * The published pages, in menu order. The anon key only sees published pages, so drafts never reach
 * the built site. A failed read throws: a build must not publish an empty site over a good one.
 */
async function readSite(): Promise<Site> {
  // A sample page is no saved record, so it goes without the id it is seeded with and the preview marks nothing.
  if (supatype === null) return { pages: withPaths(seed.page.map(({ title, slug, description, body }) => ({ title, slug, description, body }))), sample: true }
  const { data, error } = await supatype.from("page").select().order("navOrder", { ascending: true })
  if (error !== null) throw new Error(`Could not read the pages: ${error.message}`)
  return { pages: withPaths(data ?? []), sample: false }
}

let built: Promise<Site> | undefined

/** The site's pages: read once for a whole build, and on every request by the dev server. */
export function loadSite(): Promise<Site> {
  if (!import.meta.env.PROD) return readSite()
  built ??= readSite()
  return built
}
