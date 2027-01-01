import type { Env } from "./context.js"

/**
 * The project's own site, which is the only place a buyer is ever sent back to. `given` is the address
 * from the connection in Studio, which wins over the settings as it is the one a person can see.
 */
export function siteAddress(env: Env, given?: string): string | null {
  const address =
    given || env["SITE_ADDRESS"] || env["SITE_URL"] || (typeof process === "undefined" ? undefined : process.env["SITE_URL"])
  if (!address || !URL.canParse(address) || !/^https?:/i.test(address)) return null
  return address.replace(/\/+$/, "")
}

/** A page of the site, or null for anything that could lead somewhere else. */
export function returnUrl(site: string, path: unknown): string | null {
  const wanted = path ?? "/"
  if (typeof wanted !== "string" || !wanted.startsWith("/") || wanted.startsWith("//")) return null
  // Browsers read a backslash as a slash and drop some control characters, so neither is allowed.
  if (/[\\\u0000-\u001f\u007f]/.test(wanted)) return null
  const url = `${site}${wanted}`
  return URL.canParse(url) && new URL(url).origin === new URL(site).origin ? url : null
}
