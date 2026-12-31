import { CLOUD_STUDIO_ORIGIN, isCloudProjectUrl, originOf } from "@supatype/client/bindings"

/** One URL or origin, or several. */
export type StudioOrigins = string | readonly string[]

/** The space separated origins a script tag's attribute names, or undefined when the tag has none. */
export function originList(value: string | undefined): string[] | undefined {
  return value?.split(/\s+/).filter((origin) => origin !== "")
}

/**
 * The exact origins the bridge believes. Naming `studioOrigin` replaces the defaults, so a page can
 * narrow trust as well as widen it. With none named, Studio is at the client URL's origin, plus
 * Supatype Cloud's for a Cloud project. With nothing at all, nothing is trusted: a page never
 * trusts whoever messages it first.
 */
export function trustedOrigins(studioOrigin: StudioOrigins | undefined, clientUrl: string | undefined): ReadonlySet<string> {
  const urls =
    studioOrigin === undefined
      ? clientUrl === undefined ? [] : [clientUrl, ...(isCloudProjectUrl(clientUrl) ? [CLOUD_STUDIO_ORIGIN] : [])]
      : typeof studioOrigin === "string" ? [studioOrigin] : studioOrigin
  return new Set(urls.map((url) => originOf(url)).filter((origin) => origin !== null))
}
