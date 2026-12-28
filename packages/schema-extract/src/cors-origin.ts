/** What an entry of a CORS origin list may be, for `api.corsOrigins` and a function's own list. */

/**
 * `*`, or an http/https origin: scheme, host, optional port, with no path, query, fragment or
 * userinfo (one trailing slash is allowed).
 */
export function isCorsOriginEntry(entry: string): boolean {
  if (entry === "*") return true
  try {
    const url = new URL(entry)
    const afterScheme = entry.replace(/^[a-z]+:\/\//i, "").replace(/\/$/, "")
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.hostname !== "" &&
      !/[/?#@]/.test(afterScheme)
    )
  } catch {
    return false
  }
}
