/**
 * A Shopify app, written as an integration definition. Read the README beside this file first.
 *
 * Every secret is named with env("..."). The server reads SUPATYPE_INTEGRATION_<NAME>, so the two
 * secrets here are SUPATYPE_INTEGRATION_SHOPIFY_CLIENT_ID and SUPATYPE_INTEGRATION_SHOPIFY_CLIENT_SECRET.
 *
 * Facts below were checked against shopify.dev; the README lists the page for each.
 */
import { defineIntegration, env } from "@supatype/cli"

/** Shopify session tokens are signed with the app's client secret (HS256). */
const clientSecret = env("SHOPIFY_CLIENT_SECRET")
const clientId = env("SHOPIFY_CLIENT_ID")

/** Admin API version: YYYY-MM, one release every three months. */
const API_VERSION = "2026-10"

/** A shop's own domain, the only host a tenant may name. */
const SHOP_DOMAIN = "[a-z0-9][a-z0-9-]*\\.myshopify\\.com"

const signIn = {
  verify: { alg: "HS256", secret: clientSecret },
  // iss is the shop's https origin followed by /admin; "*" matches the shop's one DNS label.
  issuer: "https://*.myshopify.com/admin",
  // aud is the app's client ID.
  audience: clientId,
  // dest is the shop's https origin; "|host" keeps the host only.
  tenant: "dest|host",
  // sub is the merchant user. The shop comes first so the same user id in two shops never collides.
  subject: ["dest|host", "sub"],
  claims: { "app_metadata.shop": "dest|host" },
} as const

const connection = {
  obtain: "token-exchange",
  keyUrl: "https://{tenant}/admin/oauth/access_token",
  exchange: {
    form: {
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      client_id: clientId,
      client_secret: clientSecret,
      subject_token: "{subjectToken}",
      subject_token_type: "urn:ietf:params:oauth:token-type:id_token",
      requested_token_type: "urn:shopify:params:oauth:token-type:offline-access-token",
      // Apps created on or after 1 December 2026 must use expiring offline tokens.
      expiring: "1",
    },
  },
  renew: {
    form: {
      grant_type: "refresh_token",
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: "{renewalKey}",
    },
    // An expiring offline token lasts one hour.
    before: "5m",
    // A refresh token lasts 90 days, so a quiet shop is refreshed well inside that.
    keepAlive: "60d",
    // 401 invalid_request is terminal: the refresh token is gone or the app was uninstalled.
    finalStatus: [401],
  },
  // A shop brought in with an old offline token that never expires has it exchanged once for an
  // expiring one with a refresh token. Shopify retires the old token at once, so the server records
  // the attempt before sending and never sends it twice.
  swap: {
    form: {
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      client_id: clientId,
      client_secret: clientSecret,
      subject_token: "{key}",
      subject_token_type: "urn:shopify:params:oauth:token-type:offline-access-token",
      requested_token_type: "urn:shopify:params:oauth:token-type:offline-access-token",
      expiring: "1",
    },
  },
  // The response names (access_token, expires_in, refresh_token, refresh_token_expires_in, scope)
  // are the defaults, and they are Shopify's.
  baseUrl: `https://{tenant}/admin/api/${API_VERSION}`,
  apply: { header: "X-Shopify-Access-Token", format: "{key}" },
  budget: { style: "body", path: "extensions.cost.throttleStatus.currentlyAvailable" },
  // The session token names the shop by domain, but Shopify's own data names it by number. After a
  // sign-in the server asks the GraphQL Admin API for the shop (under baseUrl, so the API version is
  // the one above). Its id is a global id such as gid://shopify/Shop/123; `|tail` keeps the part after
  // the last "/", the number, which goes in the user's app metadata.
  session: {
    request: { method: "POST", path: "/graphql.json", body: { query: "{ shop { id } }" } },
    claims: { "app_metadata.shop_id": "data.shop.id|tail" },
  },
} as const

const events = {
  signature: { style: "hmac-base64", header: "X-Shopify-Hmac-Sha256", secret: clientSecret },
  // A unique id for each delivery, used to drop a repeat.
  id: { header: "X-Shopify-Webhook-Id" },
  // For example "products/update".
  topic: { header: "X-Shopify-Topic" },
  // The signature covers the body only, so the shop header is not signed.
  tenant: { header: "X-Shopify-Shop-Domain", unsigned: true },
  keepHeaders: ["X-Shopify-API-Version", "X-Shopify-Event-Id"],
} as const

/**
 * The three mandatory privacy topics, plus the uninstall that ends the connection.
 *
 * The shop header is not signed, so each rule reads the shop from the signed body instead
 * (`tenant.body`), and the server refuses a delivery whose header names another shop. The topic
 * header is not signed either, so `requires` and `forbids` stop one topic's body being sent as a
 * wider one: a customer redact must carry `customer`, and a shop redact or an uninstall must not.
 * `customer` may hold only an email, so a customer redact falls back to the email column.
 */
const erasure = {
  "customers/redact": {
    eraseSubject: "customer.id",
    eraseSubjectFallback: "customer.email",
    tenant: { body: "shop_domain" },
    requires: ["customer"],
  },
  "shop/redact": { eraseTenant: true, tenant: { body: "shop_domain" }, forbids: ["customer"] },
  // The uninstall body is the shop record: it names the shop as myshopify_domain, not shop_domain.
  "app/uninstalled": { removeConnection: true, tenant: { body: "myshopify_domain" }, forbids: ["customer", "shop_domain"] },
} as const

export default defineIntegration({
  name: "shopify",
  tenant: "shop",
  tenantPattern: SHOP_DOMAIN,
  signIn,
  events,
  connection,
  erasure,
})
