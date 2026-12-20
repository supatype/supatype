/**
 * Assertions for the Shopify starter, run by tests/integration/scripts/shopify-e2e.sh against a
 * live Supatype stack, the real integrations/shopify definition and the mock Shopify container.
 */
import { createHmac } from "node:crypto"

const required = (name) => {
  const value = process.env[name]
  if (value === undefined || value === "") throw new Error(`${name} is not set`)
  return value
}

const baseUrl = required("BASE_URL").replace(/\/+$/, "")
const anonKey = required("ANON_KEY")
const serviceRoleKey = required("SERVICE_ROLE_KEY")
const clientId = required("SHOPIFY_CLIENT_ID")
const clientSecret = required("SHOPIFY_CLIENT_SECRET")
const controlUrl = required("MOCK_CONTROL_URL").replace(/\/+$/, "")
const tenant = "mock.myshopify.com"

let failures = 0
function check(ok, label, detail = "") {
  if (ok) {
    console.log(`  ok   ${label}`)
    return
  }
  failures += 1
  console.error(`  FAIL ${label}${detail === "" ? "" : `: ${detail}`}`)
}
function expect(ok, label, detail = "") {
  check(ok, label, detail)
  if (!ok) throw new Error(label)
}
async function request(url, init = {}) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) })
  const text = await response.text()
  let json = null
  try {
    json = text === "" ? null : JSON.parse(text)
  } catch {
    json = null
  }
  return { status: response.status, text, json, headers: response.headers }
}
function base64url(value) {
  return Buffer.from(value).toString("base64url")
}
function sessionToken() {
  const now = Math.floor(Date.now() / 1000)
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))
  const payload = base64url(
    JSON.stringify({
      iss: `https://${tenant}/admin`,
      dest: `https://${tenant}`,
      aud: clientId,
      sub: "e2e-shop-user",
      iat: now - 5,
      nbf: now - 5,
      exp: now + 300,
    }),
  )
  const signature = createHmac("sha256", clientSecret).update(`${header}.${payload}`).digest("base64url")
  return `${header}.${payload}.${signature}`
}
function webhookHeaders(body, id, signature = createHmac("sha256", clientSecret).update(body).digest("base64")) {
  return {
    "content-type": "application/json",
    "x-shopify-hmac-sha256": signature,
    "x-shopify-webhook-id": id,
    "x-shopify-topic": "products/update",
    "x-shopify-shop-domain": tenant,
  }
}
async function mockState() {
  const response = await request(`${controlUrl}/state`)
  expect(response.status === 200 && response.json !== null, "mock Shopify control endpoint answers", `status ${response.status}`)
  return response.json
}
// First copy runs on the server's one minute sync tick, so allow more than a full tick.
async function poll(label, fn, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    last = await fn()
    if (last.ok) return last.value
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error(`${label} timed out${last?.detail ? `: ${last.detail}` : ""}`)
}
async function userProducts(token, select = "title,handle,status,vendor,shop,shop_id") {
  return request(`${baseUrl}/rest/v1/shopify_products?select=${encodeURIComponent(select)}&order=title.asc`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
  })
}

// 1. The built SPA is served by Supatype and loads its env script.
const page = await request(`${baseUrl}/`)
expect(page.status === 200 && page.text.includes('id="root"'), "GET / serves the built starter shell", `status ${page.status}`)
const assetMatch = page.text.match(/<script type="module"[^>]+src="([^"]+\.js)"/)
expect(assetMatch !== null, "built index references a module asset")
const asset = await request(`${baseUrl}${assetMatch[1]}`)
expect(asset.status === 200 && (asset.headers.get("content-type") ?? "").includes("javascript"), "built module asset is served as JavaScript", `status ${asset.status}`)
const envScript = await request(`${baseUrl}/supatype-env.js`)
check(envScript.status === 200 && envScript.text.includes("window.__SUPATYPE_ENV__") && envScript.text.includes(anonKey), "/supatype-env.js hands the page the stack anon key")

// 2. Unsigned and bad-signature sign-ins are refused.
const badTokenResponse = await request(`${baseUrl}/auth/v1/token?grant_type=token_exchange`, {
  method: "POST",
  headers: { apikey: anonKey, "content-type": "application/json" },
  body: JSON.stringify({ integration: "shopify", subject_token: `${sessionToken().slice(0, -4)}AAAA` }),
})
check(badTokenResponse.status === 400, "a token with a bad signature is refused", `status ${badTokenResponse.status}`)

// 3. A real HS256 App Bridge session token exchanges for a Supatype session, gets the shop
// connection key, and runs the shop id session lookup during sign-in.
const exchange = await request(`${baseUrl}/auth/v1/token?grant_type=token_exchange`, {
  method: "POST",
  headers: { apikey: anonKey, "content-type": "application/json" },
  body: JSON.stringify({ integration: "shopify", subject_token: sessionToken() }),
})
expect(exchange.status === 200 && typeof exchange.json?.access_token === "string", "token exchange returns a Supatype session", `status ${exchange.status} body ${exchange.text.slice(0, 200)}`)
const accessToken = exchange.json.access_token
const user = exchange.json.user ?? {}
const metadata = user.app_metadata ?? user.appMetadata ?? {}
check(metadata.shop === tenant, "session app_metadata carries the shop domain", JSON.stringify(metadata))
check(String(metadata.shop_id ?? "") === "123456789", "session lookup filled app_metadata.shop_id with the numeric shop id", String(metadata.shop_id ?? "missing"))

// 4. The connection key hand-out answers the service role, points at the shop's API version and
// carries the budget from the mock GraphQL answer.
const handout = await request(`${baseUrl}/integrations/v1/connections/shopify/key`, {
  method: "POST",
  headers: { Authorization: `Bearer ${serviceRoleKey}`, "content-type": "application/json" },
  body: JSON.stringify({ tenant }),
})
expect(handout.status === 200 && handout.json?.tenant === tenant, "key hand-out returns the shop connection", `status ${handout.status} body ${handout.text.slice(0, 200)}`)
check(handout.json.baseUrl === `https://${tenant}/admin/api/2026-10`, "hand-out base URL uses the shop and API version", String(handout.json.baseUrl))
check(handout.json.header?.name === "X-Shopify-Access-Token" && handout.json.header?.value === "mock-access-token", "hand-out carries the Shopify access token header", JSON.stringify({ name: handout.json.header?.name }))
check(handout.json.budget?.remaining === 1999, "hand-out reports the GraphQL call budget", JSON.stringify(handout.json.budget))
const noService = await request(`${baseUrl}/integrations/v1/connections/shopify/key`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ tenant }),
})
check(noService.status === 401, "key hand-out refuses a request without the service role key", `status ${noService.status}`)

// 5. First copy filled products from the mock Shopify listing; the signed-in merchant session can
// read only its own shop's rows through RLS.
const firstCopy = await poll("first copy of products", async () => {
  const response = await userProducts(accessToken)
  if (response.status !== 200) return { ok: false, detail: `status ${response.status} ${response.text.slice(0, 160)}` }
  const rows = Array.isArray(response.json) ? response.json : []
  return rows.length === 1 ? { ok: true, value: rows[0] } : { ok: false, detail: `rows ${rows.length}` }
})
check(firstCopy.title === "The Minimal Snowboard" && firstCopy.handle === "the-minimal-snowboard", "first copy saved the product row", JSON.stringify(firstCopy))
check(firstCopy.status === "active" && firstCopy.shop === tenant, "row has the lower-cased status and shop tenant", JSON.stringify(firstCopy))
check(String(firstCopy.shop_id) === "123456789", "product row got shop_id from the session lookup", String(firstCopy.shop_id))
const anonRead = await request(`${baseUrl}/rest/v1/shopify_products?select=title`, { headers: { apikey: anonKey } })
check(anonRead.status !== 200 || (Array.isArray(anonRead.json) && anonRead.json.length === 0), "anonymous REST read cannot see the synced products", `status ${anonRead.status} body ${anonRead.text.slice(0, 120)}`)

// 6. A forged webhook is refused, and a signed webhook causes a refetch that updates the row.
const beforeWebhook = await mockState()
const forgedBody = JSON.stringify({ id: 111, admin_graphql_api_id: "gid://shopify/Product/111", title: "Forged title" })
const forged = await request(`${baseUrl}/events/v1/shopify`, {
  method: "POST",
  headers: webhookHeaders(forgedBody, "e2e-forged-event", "not-a-valid-signature"),
  body: forgedBody,
})
check(forged.status === 401, "a forged Shopify webhook is refused", `status ${forged.status}`)
const afterForged = await mockState()
check(afterForged.products[0].title === beforeWebhook.products[0].title, "forged webhook did not refetch or change the product")

const renamedTitle = `Updated by webhook ${Date.now()}`
const rename = await request(`${controlUrl}/rename?title=${encodeURIComponent(renamedTitle)}`)
expect(rename.status === 200, "mock control renamed the product", `status ${rename.status}`)
const webhookBody = JSON.stringify({
  id: 111,
  admin_graphql_api_id: "gid://shopify/Product/111",
  title: "Webhook body title must be ignored",
  updated_at: "2026-12-19T00:00:00Z",
})
const webhookId = `e2e-product-update-${Date.now()}`
const webhook = await request(`${baseUrl}/events/v1/shopify`, {
  method: "POST",
  headers: webhookHeaders(webhookBody, webhookId),
  body: webhookBody,
})
expect(webhook.status === 200 && webhook.json?.received === true && webhook.json?.duplicate === false, "signed Shopify webhook is accepted", `status ${webhook.status} body ${webhook.text.slice(0, 200)}`)
const duplicate = await request(`${baseUrl}/events/v1/shopify`, {
  method: "POST",
  headers: webhookHeaders(webhookBody, webhookId),
  body: webhookBody,
})
check(duplicate.status === 200 && duplicate.json?.received === true && duplicate.json?.duplicate === true, "a repeated webhook delivery is deduplicated", `status ${duplicate.status} body ${duplicate.text.slice(0, 160)}`)
await poll("webhook refetch to update the product row", async () => {
  const response = await userProducts(accessToken, "title,shop_id")
  const rows = Array.isArray(response.json) ? response.json : []
  if (response.status === 200 && rows.length === 1 && rows[0].title === renamedTitle) return { ok: true, value: rows[0] }
  return { ok: false, detail: `status ${response.status} rows ${rows.length} title ${rows[0]?.title ?? "none"}` }
})
const afterWebhook = await mockState()
check(afterWebhook.counts.productRefetch > beforeWebhook.counts.productRefetch, "webhook handler refetched the product from Shopify", `before ${beforeWebhook.counts.productRefetch} after ${afterWebhook.counts.productRefetch}`)
check(afterWebhook.counts.tokenExchange > 0 && afterWebhook.counts.refresh === 0, "mock Shopify saw the token exchange and no renewal yet", JSON.stringify(afterWebhook.counts))

console.log("")
if (failures > 0) {
  console.error(`${failures} Shopify starter check(s) failed`)
  process.exit(1)
}
console.log("PASS: the Shopify starter signed in, synced, and handled webhooks end to end")
