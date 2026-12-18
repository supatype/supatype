/**
 * The App Bridge side of the starter: ask Shopify for a session token, trade it for a Supatype
 * session, and let the client store the session in memory only. Shopify's App Bridge script in
 * index.html puts `window.shopify` on the page when the app runs inside Shopify Admin.
 */

interface ShopifyAppBridge {
  idToken(): Promise<string>
}

interface SupatypePageEnv {
  readonly url?: string
  readonly anonKey?: string
}

declare global {
  interface Window {
    shopify?: ShopifyAppBridge
    __SUPATYPE_ENV__?: SupatypePageEnv
  }
}

export interface ShopifySessionTokens {
  readonly accessToken: string
  readonly refreshToken: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function readTokens(value: unknown): ShopifySessionTokens {
  if (!isRecord(value)) throw new Error("The Shopify sign-in answer was not a session.")
  const accessToken = value["access_token"]
  const refreshToken = value["refresh_token"]
  if (typeof accessToken !== "string" || accessToken === "" || typeof refreshToken !== "string" || refreshToken === "") {
    throw new Error("The Shopify sign-in answer carried no access token. Check the integration credentials and that the app is installed.")
  }
  return { accessToken, refreshToken }
}

/**
 * Trade the current App Bridge session token for Supatype session tokens. The server verifies the
 * Shopify signature, creates or finds the user for this shop, obtains the shop's offline key and
 * runs the session lookup that puts `shop` and `shop_id` into app metadata.
 */
export async function exchangeShopifyToken(): Promise<ShopifySessionTokens> {
  const bridge = window.shopify
  if (bridge === undefined || typeof bridge.idToken !== "function") {
    throw new Error("Open this app inside Shopify Admin so App Bridge can issue a session token.")
  }
  const env = window.__SUPATYPE_ENV__
  const anonKey = env?.anonKey ?? ""
  if (anonKey === "") throw new Error("The page has no Supatype anon key. Serve it from Supatype so /supatype-env.js loads.")
  const baseUrl = (env?.url ?? window.location.origin).replace(/\/+$/, "")
  const subjectToken = await bridge.idToken()
  const response = await fetch(`${baseUrl}/auth/v1/token?grant_type=token_exchange`, {
    method: "POST",
    headers: { "content-type": "application/json", apikey: anonKey },
    body: JSON.stringify({ integration: "shopify", subject_token: subjectToken }),
  })
  if (!response.ok) throw new Error(`Shopify sign-in was refused (${response.status}).`)
  return readTokens(await response.json())
}
