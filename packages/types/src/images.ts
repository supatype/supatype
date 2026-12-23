/**
 * Where a rich text image may load from. The editor, the HTML renderer and the React renderer all
 * ask this one module, so a document the editor accepts is one a page shows, and the reverse.
 *
 * An image address is http, https or a path on the page's own site. A data URL is refused, so a
 * document never carries an image inside itself, and so is every other scheme. An address that
 * starts with two slashes (`//other.site/x.png`, or `/\other.site` as a browser reads it) points at
 * another site while looking like a path, so it is refused too.
 *
 * `imageHosts`, when given, is the list of other sites a linked image may come from, such as
 * `images.unsplash.com`. An http or https address on any other site is then refused. Without it,
 * any http or https site is allowed.
 */

/** `url` as a browser reads it: tabs and newlines dropped anywhere, control characters trimmed. */
function asBrowserReads(url: string): string {
  return url.replace(/[\t\n\r]/g, "").replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, "")
}

/** The host of an absolute http or https address, lower case, or undefined for any other address. */
function webHost(url: string): string | undefined {
  try {
    const parsed = new URL(url)
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.hostname.toLowerCase() : undefined
  } catch {
    return undefined
  }
}

/** A host as a list names it: lower case, with no surrounding space. */
function normalizeImageHost(host: string): string {
  return host.trim().toLowerCase()
}

/** A setting's list of image hosts: each in lower case, with blanks, repeats and non-strings dropped. */
export function imageHostList(hosts: readonly unknown[]): string[] {
  const named = hosts.filter((host): host is string => typeof host === "string").map(normalizeImageHost)
  return [...new Set(named.filter((host) => host !== ""))]
}

/**
 * The address an image may load from, as a browser reads it, or undefined when a page must not
 * load it. With `imageHosts`, an absolute address must be on one of those hosts.
 */
export function safeImageSrc(url: string | undefined, imageHosts?: readonly string[]): string | undefined {
  if (url === undefined) return undefined
  const src = asBrowserReads(url)
  if (src === "" || /^[\\/]{2}/.test(src)) return undefined
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(src)?.[1]
  if (scheme === undefined) return src
  const host = webHost(src)
  if (host === undefined) return undefined
  if (imageHosts === undefined) return src
  return imageHosts.some((allowed) => normalizeImageHost(allowed) === host) ? src : undefined
}

/**
 * The address of an image linked from another site, or undefined when `url` is not an https address
 * on one of `imageHosts`. A path or plain http is refused here: a link is to someone else's image.
 */
export function linkedImageSrc(url: string, imageHosts: readonly string[]): string | undefined {
  const src = safeImageSrc(url, imageHosts)
  return src !== undefined && src.toLowerCase().startsWith("https:") ? src : undefined
}
