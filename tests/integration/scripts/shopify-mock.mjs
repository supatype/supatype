/**
 * A small stand-in for Shopify for the live-stack Shopify starter test.
 *
 * Runs in a node container on the compose network as mock.myshopify.com. It answers the token
 * exchange, renewal, the GraphQL session lookup, first copy listings, refetches and a plain HTTP
 * control port used by tests/integration/scripts/shopify-e2e.mjs to rename the product before a
 * webhook is sent. It is test-only and never exposed outside the test network except the control
 * port bound to loopback.
 */
import { readFileSync } from "node:fs"
import { createServer as createHttpServer } from "node:http"
import { createServer as createHttpsServer } from "node:https"
import { join } from "node:path"

const certDir = process.env.MOCK_CERT_DIR ?? "/certs"
const clientId = process.env.MOCK_CLIENT_ID ?? "mock-client-id"
const clientSecret = process.env.MOCK_CLIENT_SECRET ?? "mock-client-secret"
const tenant = "mock.myshopify.com"
const shopId = "123456789"
const accessToken = "mock-access-token"

const state = {
  products: [
    {
      legacyId: "111",
      title: "The Minimal Snowboard",
      handle: "the-minimal-snowboard",
      vendor: "Supatype",
      productType: "Starter",
      status: "active",
      updatedAt: "2026-12-18T10:00:00.000Z",
      options: [{ id: "1", name: "Title", position: 1, values: ["Default Title"] }],
      variants: [{ id: "222", title: "Default Title", sku: "SNOW-1", price: "299.00", updatedAt: "2026-12-18T10:00:00.000Z" }],
    },
  ],
  counts: { tokenExchange: 0, refresh: 0, graphql: 0, sessionLookup: 0, productList: 0, productRefetch: 0, variantList: 0 },
}

const pageInfo = { hasNextPage: false, endCursor: null }
const extensions = { cost: { throttleStatus: { currentlyAvailable: 1999 } } }

function productNode(product) {
  return {
    id: `gid://shopify/Product/${product.legacyId}`,
    legacyResourceId: product.legacyId,
    title: product.title,
    handle: product.handle,
    vendor: product.vendor,
    productType: product.productType,
    status: product.status.toUpperCase(),
    updatedAt: product.updatedAt,
    options: product.options.map((option) => ({
      id: `gid://shopify/ProductOption/${option.id}`,
      name: option.name,
      position: option.position,
      values: option.values,
    })),
  }
}

function variantNode(product, variant) {
  return {
    id: `gid://shopify/ProductVariant/${variant.id}`,
    legacyResourceId: variant.id,
    title: variant.title,
    sku: variant.sku,
    price: variant.price,
    updatedAt: variant.updatedAt,
    product: { legacyResourceId: product.legacyId },
  }
}

function idTail(value) {
  if (typeof value !== "string") return ""
  return value.slice(value.lastIndexOf("/") + 1)
}

function findProduct(id) {
  const wanted = idTail(id)
  return state.products.find((product) => product.legacyId === wanted) ?? state.products[0]
}

function graphqlAnswer(query, variables) {
  const answer = (data) => ({ data, extensions })
  if (/\bshop\b\s*\{\s*id\b/.test(query)) {
    state.counts.sessionLookup += 1
    return answer({ shop: { id: `gid://shopify/Shop/${shopId}` } })
  }
  if (/\bproducts\s*\(/.test(query)) {
    state.counts.productList += 1
    return answer({ products: { nodes: state.products.map(productNode), pageInfo } })
  }
  if (/\bproduct\s*\(/.test(query)) {
    state.counts.productRefetch += 1
    const product = findProduct(variables?.id)
    return answer({ product: productNode(product) })
  }
  if (/\bproductVariants\s*\(/.test(query)) {
    state.counts.variantList += 1
    const nodes = state.products.flatMap((product) => product.variants.map((variant) => variantNode(product, variant)))
    return answer({ productVariants: { nodes, pageInfo } })
  }
  if (/\bproductVariant\s*\(/.test(query)) {
    const product = state.products[0]
    const variant = product.variants[0]
    return answer({ productVariant: variantNode(product, variant) })
  }
  if (/\bcollections\s*\(/.test(query)) return answer({ collections: { nodes: [], pageInfo } })
  if (/\bcollection\s*\(/.test(query)) return answer({ collection: null })
  if (/\bcustomers\s*\(/.test(query)) return answer({ customers: { nodes: [], pageInfo } })
  if (/\bcustomer\s*\(/.test(query)) return answer({ customer: null })
  if (/\borders\s*\(/.test(query)) return answer({ orders: { nodes: [], pageInfo } })
  if (/\border\s*\(/.test(query)) return answer({ order: null })
  if (/\bfiles\s*\(/.test(query)) return answer({ files: { nodes: [], pageInfo } })
  if (/\bnode\s*\(/.test(query)) return answer({ node: null })
  return answer({})
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on("data", (chunk) => chunks.push(chunk))
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
  })
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, { "content-type": "application/json" })
  res.end(text)
}

const httpsServer = createHttpsServer(
  {
    key: readFileSync(join(certDir, "mock.key")),
    cert: readFileSync(join(certDir, "mock.crt")),
  },
  async (req, res) => {
    try {
      const path = (req.url ?? "").split("?")[0]
      if (req.method === "POST" && path === "/admin/oauth/access_token") {
        const form = new URLSearchParams(await readBody(req))
        if (form.get("client_id") !== clientId || form.get("client_secret") !== clientSecret) {
          sendJson(res, 401, { error: "invalid_client" })
          return
        }
        if (form.get("grant_type") === "refresh_token") {
          state.counts.refresh += 1
          if (!form.get("refresh_token")) {
            sendJson(res, 401, { error: "invalid_request" })
            return
          }
        } else {
          if (!form.get("subject_token")) {
            sendJson(res, 400, { error: "invalid_request" })
            return
          }
          state.counts.tokenExchange += 1
        }
        sendJson(res, 200, {
          access_token: accessToken,
          expires_in: 3600,
          refresh_token: "mock-refresh-token",
          refresh_token_expires_in: 7776000,
          scope: "read_products,read_customers,read_orders",
        })
        return
      }
      if (path === "/admin/api/2026-10/graphql.json" && req.method === "POST") {
        if (req.headers["x-shopify-access-token"] !== accessToken) {
          sendJson(res, 401, { errors: [{ message: "Invalid API key or access token" }] })
          return
        }
        state.counts.graphql += 1
        const body = JSON.parse(await readBody(req))
        const query = typeof body?.query === "string" ? body.query : ""
        sendJson(res, 200, graphqlAnswer(query, body?.variables))
        return
      }
      sendJson(res, 404, { error: "not found" })
    } catch (error) {
      sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
    }
  },
)

const controlServer = createHttpServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1")
  if (url.pathname === "/state") {
    sendJson(res, 200, {
      tenant,
      products: state.products.map((product) => ({ id: product.legacyId, title: product.title, updatedAt: product.updatedAt })),
      counts: state.counts,
    })
    return
  }
  if (url.pathname === "/rename") {
    const title = url.searchParams.get("title")
    if (title === null || title === "") {
      sendJson(res, 400, { error: "title is required" })
      return
    }
    const product = state.products[0]
    product.title = title
    product.updatedAt = new Date(Date.parse(product.updatedAt) + 1000).toISOString()
    for (const variant of product.variants) variant.updatedAt = product.updatedAt
    sendJson(res, 200, { product: { id: product.legacyId, title: product.title, updatedAt: product.updatedAt } })
    return
  }
  if (url.pathname === "/health") {
    res.writeHead(200, { "content-type": "text/plain" })
    res.end("ok")
    return
  }
  sendJson(res, 404, { error: "not found" })
})

httpsServer.listen(443, "0.0.0.0")
controlServer.listen(8080, "0.0.0.0")
console.log(`mock Shopify listening for ${tenant} and control on 8080`)
