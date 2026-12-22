/**
 * Which `message` events `useLivePreview` believes.
 *
 * A preview message repaints the page with whatever it carries, so it is only applied when Studio
 * sent it. Two checks, taken from the two editors that solved this first:
 *
 *   - The sender's origin is compared exactly with the origins Studio is served from, as Payload's
 *     live preview compares `event.origin` with its `serverURL`.
 *   - The sending window must be the one this page is framed by, as Sanity's comlink pins the one
 *     window it handshook with. Studio's pane is that parent; any other window is not Studio.
 *
 * Studio is served at `/studio/` on the project's API URL, so the client's URL names its origin
 * unless the app says otherwise. A Cloud project (`<ref>.supatype.io`) is managed from
 * `https://studio.supatype.com`, so that origin is trusted too when nothing is configured. With
 * neither a client URL nor a setting, nothing is trusted: an unknown sender is never Studio, and a
 * page never trusts whoever messages it first.
 */
import { originOf } from "@supatype/client/bindings"

/** One URL or origin, or several, that Studio may post previews from. */
export type StudioOrigins = string | readonly string[]

/** A space cannot appear in a URL, so it cannot split one. */
const URL_SEPARATOR = " "

/** Where Supatype Cloud serves Studio, for every project on the managed domain. */
export const CLOUD_STUDIO_ORIGIN = "https://studio.supatype.com"

const CLOUD_PROJECT_DOMAIN = ".supatype.io"

/** True when `clientUrl` is a Cloud project, whose Studio is not at the client's own origin. */
function isCloudProjectUrl(clientUrl: string): boolean {
  try {
    const { hostname, protocol } = new URL(clientUrl)
    return protocol === "https:" && hostname.endsWith(CLOUD_PROJECT_DOMAIN)
  } catch {
    return false
  }
}

/** The origins Studio is served from when the app names none: the client's, plus Cloud's for a Cloud project. */
function defaultStudioUrls(clientUrl: string | undefined): string[] {
  if (clientUrl === undefined) return []
  return isCloudProjectUrl(clientUrl) ? [clientUrl, CLOUD_STUDIO_ORIGIN] : [clientUrl]
}

/**
 * The URLs Studio may post from, as one string: the ones `configured` names, else the defaults for
 * the client URL. Naming any origin replaces the defaults, so an app can narrow trust as well as widen it.
 *
 * A string so a hook can depend on it: a caller's inline array is a new array every render, and the
 * listener should be replaced only when the URLs themselves change.
 */
export function studioUrlsKey(configured: StudioOrigins | undefined, clientUrl: string | undefined): string {
  const urls = configured ?? defaultStudioUrls(clientUrl)
  return typeof urls === "string" ? urls : urls.join(URL_SEPARATOR)
}

/** The exact origins a `studioUrlsKey` names; an entry that is not an absolute URL names none. */
export function trustedStudioOrigins(urlsKey: string): ReadonlySet<string> {
  return new Set(urlsKey.split(URL_SEPARATOR).map((url) => originOf(url)).filter((origin) => origin !== null))
}

/**
 * Say, once per origin, that a preview from `origin` was refused.
 *
 * A Studio served somewhere other than the client's URL is a configuration a developer has to make,
 * and without this the only symptom is a preview that never updates.
 */
export function warnRefusedOrigin(origin: string, warned: Set<string>): void {
  if (warned.has(origin)) return
  warned.add(origin)
  console.warn(
    `[supatype] useLivePreview ignored a live preview message from ${origin}, which is not a trusted ` +
      "Studio origin. If Studio is served from there, pass it as `studioOrigin`.",
  )
}
