/**
 * What the page asks the auth server's gateway before it draws anything: the app's name. The page is
 * a static bundle with nothing about a project built into it, so this is how it learns the one thing
 * that is not in its own address.
 *
 * It needs no API address and no key. The page is on the same origin as `/auth/v1`, and the routes it
 * calls (settings, authorize, token, otp, the consent routes) read no `apikey`, in a self-hosted
 * deployment or on Cloud.
 */

/** The key the client is given because it insists on one. Nothing on the page's routes reads it. */
export const NO_ANON_KEY = "consent-page"

export interface ConsentConfig {
  /** What the app calls itself (`mcp.app.name`), or the host the page is served from. */
  appName: string
}

/** The page's own address, as far as the config needs it. */
export interface ConsentPageAddress {
  /** `location.pathname`: `/auth/v1/oauth/consent`. */
  pathname: string
  /** `location.host`: the name shown when the app gave none. */
  host: string
}

/** The config's address: `/config` under the page's own. Same-origin, so it is relative. */
export function consentConfigUrl(pathname: string): string {
  return `${pathname.replace(/\/+$/, "")}/config`
}

function nameFrom(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null
  const app: unknown = Reflect.get(body, "app")
  if (typeof app !== "object" || app === null) return null
  const name: unknown = Reflect.get(app, "name")
  return typeof name === "string" && name.trim() !== "" ? name.trim() : null
}

/**
 * Read the config. A server that does not answer it (an older one, or a network failure) leaves the
 * page working under the host's name rather than showing nothing.
 */
export async function loadConsentConfig(page: ConsentPageAddress, fetcher: typeof fetch = fetch): Promise<ConsentConfig> {
  try {
    const res = await fetcher(consentConfigUrl(page.pathname), { credentials: "same-origin", headers: { Accept: "application/json" } })
    if (res.ok) return { appName: nameFrom(await res.json()) ?? page.host }
  } catch {
    // Falls through to the host.
  }
  return { appName: page.host }
}
