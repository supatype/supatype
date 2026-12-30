/** Schemes a browser would run, or open as a page of its own: no redirect address may use one. */
const REFUSED_SCHEMES = new Set(["about:", "blob:", "data:", "file:", "javascript:", "vbscript:"])

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"])

/**
 * Whether a consent screen may send the browser to `address`: an absolute https address, http on this
 * machine, or an app's own scheme (`cursor://...`), which an administrator may register for a client.
 */
export function isRedirectAddress(address: string): boolean {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return false
  }
  if (url.protocol === "http:") return LOOPBACK_HOSTS.has(url.hostname)
  return !REFUSED_SCHEMES.has(url.protocol)
}
