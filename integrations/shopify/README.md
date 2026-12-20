# Shopify integration example

This folder is a complete integration definition for a Shopify app. Copy it into your project as `integrations/shopify/`, set the two secrets below, and push. It is the one place in the product that names Shopify; the server and the CLI know nothing about it.

[`examples/shopify`](../../examples/shopify) is a working embedded Shopify starter built from this definition: the definition and synced models, App Bridge token exchange, a Polaris page listing synced products, and a live-stack e2e script that runs without a Shopify account. `bash tests/integration/scripts/shopify-e2e.sh` exercises sign-in, key hand-out, first copy, shop scoped reads and webhooks against a mock Shopify server.

## What each part does

**Sign-in (`signIn`).** A Shopify app front end holds a short-lived session token. Your app sends it to `POST /auth/v1/token?grant_type=token_exchange` with `integration: "shopify"`. The server checks the token is signed with your app's client secret (HS256), that `iss` looks like `https://<shop>.myshopify.com/admin`, and that `aud` is your client ID. The shop comes from the `dest` claim (host only). The user is the shop plus the `sub` claim, so the same user id in two shops is two users. The shop is also put in the user's `app_metadata.shop`.

**Connection (`connection`).** On first sign-in from a shop, the server trades the same session token for an offline access token (a token exchange with `requested_token_type` offline), and stores it encrypted. It asks for an expiring token (`expiring=1`), which lasts an hour, and renews it with the refresh token five minutes before it ends. A shop nobody has touched for 60 days is refreshed anyway, because a refresh token lasts 90 days. A 401 on refresh means the app was uninstalled or the token is gone, so the connection stops retrying. Your hooks fetch the key from `POST /integrations/v1/connections/shopify/key`, which also gives the Admin API base URL and the `X-Shopify-Access-Token` header to send. After a sign-in, `session` posts the GraphQL query `{ shop { id } }` to `/graphql.json` (the Admin GraphQL API, under the same base URL and API version) and reads `data.shop.id`, a global id such as `gid://shopify/Shop/123`. The `|tail` path filter keeps the part after the last `/`, the shop's numeric id, and that goes into the user's `app_metadata.shop_id`. The session token names the shop by domain, and Shopify's own data names it by number, so rules can match either. If the call fails the sign-in still works without the value, and the next sign-in tries again. The server reads Shopify's remaining query budget from `extensions.cost.throttleStatus.currentlyAvailable` to pace calls.

**Events (`events`).** Shopify posts webhooks to `https://<your project>/events/v1/shopify`. The server checks `X-Shopify-Hmac-Sha256` (base64 HMAC-SHA256 of the exact raw body with your client secret), drops a repeat by `X-Shopify-Webhook-Id`, reads the topic from `X-Shopify-Topic`, and stores the event. It answers fast and does the mapping afterwards.

The shop comes from `X-Shopify-Shop-Domain`. Shopify does not sign that header, so the definition sets `unsigned: true`. The server then accepts an event only from a shop that already has a stored connection, and every synced model here has a `refetch`: the server asks Shopify for the row by id through that shop's connection and saves what Shopify returned, never the webhook body. The body only says which row changed. The privacy and uninstall topics have no row to refetch, so they take the shop from the signed body instead (see `erasure` below).

**Synced models (`schema/`).** Products, product variants, product options, product images, collections, customers, orders, order line items and fulfillments. Every synced model needs a `refetch` rule (the push refuses one without it), because the weekly sweep confirms a missing row with Shopify before it deletes it. Each has `shop` and `legacy_id` columns and a declared unique index on both (the push refuses a synced model without one). `legacy_id` is the number Shopify calls `id` in a webhook and `legacyResourceId` in GraphQL. `gid` is the `gid://shopify/...` string, `admin_graphql_api_id` in a webhook and `id` in GraphQL. Each model has two field maps that fill the same columns: one for webhook bodies and one for GraphQL answers (used by `refetch` and `firstCopy`). Where the two spell a value differently (Shopify's GraphQL says `ACTIVE`, a webhook says `active`) the GraphQL map uses `|lower`. Variants arrive inside the product body, so the product's `source` writes them as `children`; the variant model also has its own `source` for the first copy and a refetch. Options arrive inside the product body and line items inside the order body, so they are `children` the same way. Neither has a webhook topic, an `updatedAt` or a `legacyResourceId` in GraphQL, and GraphQL has no list of them, so each has no version column and no `firstCopy`: its own `source` has a refetch through the `node` query, and `legacy_id` is the part of `id` after the last `/` (`|tail`). The link to the parent (`product_legacy_id`, `order_legacy_id`) is filled by the parent's `children` only, because a GraphQL answer does not name it. Collections have their own topics and a first copy. Fulfillments belong to an order (`order_legacy_id`), have `fulfillments/create` and `fulfillments/update` topics, no delete topic and no first copy (GraphQL has no list of them), and keep no copy of the whole object because the webhook body carries the destination address. Product images are read as `MediaImage` files, keyed on the `MediaImage` id: a product webhook names its images with the older product image ids, which are a different set of numbers and cannot be fetched by id, so this model is filled from GraphQL only (a refetch and a first copy listing the shop's image files) and does not link to a product. All nine models are readable by the service role only: add a rule that matches a signed-in user's `shop` claim to the `shop` column before letting your app's users read them.

**The shop's number on products and orders.** The product and order models have a `shop_id` column, filled from the connection's saved session values with `fromSession: { shop_id: "shop_id" }` (the `app_metadata.shop_id` the session lookup above produces). Every row written for a shop gets its number, so an app that knows a shop by number can filter on it, and server code can reach the shop's key with `integrationFetchMatching(ctx, "shopify", { shop_id: "123" }, path, init)` from `@supatype/client/integrations`. A row whose connection has no number yet is written with `shop_id` empty.

**Privacy and uninstall (`erasure`).** Shopify requires every public app to handle three topics:

| Topic | What this definition does |
|---|---|
| `customers/redact` | `eraseSubject: "customer.id"`: sets the personal columns of that customer to null in the customer and order tables. The body must carry `customer`. Shopify may send a `customer` with only an email, so when `customer.id` is missing the rule falls back to `eraseSubjectFallback: "customer.email"` and erases the rows whose `email` column equals it. The customer and order models name that column with `erasure.subjectFallback: "email"`; a model without one is left alone by a fallback erase. |
| `shop/redact` | `eraseTenant`: deletes every row of that shop in every table, and its events and connection. The body must not carry `customer`. |
| `customers/data_request` | Not mapped, see "Not yet supported" |

`app/uninstalled` is mapped to `removeConnection`, which marks the shop's connection removed and clears the stored keys. The body must carry neither `customer` nor `shop_domain`. Shopify sends `shop/redact` 48 hours after an uninstall and `customers/redact` 5 days after the request. You have 30 days to complete them.

Because the shop header is not signed (`unsigned: true` above), each of the three rules reads the shop from the signed body with `tenant: { body: ... }`: `shop_domain` for `customers/redact` and `shop/redact`, `myshopify_domain` for `app/uninstalled` (that body is the shop record). The header must equal the body's value, or the event is refused and recorded as failed. The topic header is not signed either, so `requires` and `forbids` stop a body sent under one topic being taken for a wider one: without them a signed `customers/redact` body could be relabelled `shop/redact` and delete a whole shop. The push refuses an integration with an unsigned tenant and an erasure rule with no `tenant.body`.

**Not yet proven on a live store:** `myshopify_domain` as the shop's name in the `app/uninstalled` body. It comes from Shopify's documentation of that topic, which sends the shop record, and has not been checked against a delivery from a real shop. Until it is, an uninstall may be refused and recorded as failed, so the connection is not marked removed by that topic (a 401 on the next renewal still stops it).

## What you must set

Two secrets, from your app's settings in the Shopify Partner dashboard. The server reads them from these variables:

| Variable | What it is |
|---|---|
| `SUPATYPE_INTEGRATION_SHOPIFY_CLIENT_ID` | Your app's client ID. It is the session token's `aud` and goes in the token exchange. |
| `SUPATYPE_INTEGRATION_SHOPIFY_CLIENT_SECRET` | Your app's client secret. It signs session tokens, signs webhooks, and is sent with the token exchange. |

In a self-hosted project put `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET` in `.env`; the generated compose file passes them on under the names above. On Cloud, `supatype push` sends them. To rotate the secret, write `[env("SHOPIFY_CLIENT_SECRET"), env("SHOPIFY_CLIENT_SECRET_PREVIOUS")]` where the definition reads it.

In Shopify, subscribe the webhook endpoint to `products/create`, `products/update`, `products/delete`, `customers/create`, `customers/update`, `customers/delete`, `orders/create`, `orders/updated`, `orders/delete`, `collections/create`, `collections/update`, `collections/delete`, `fulfillments/create`, `fulfillments/update`, `app/uninstalled`, and the three compliance topics. Ask for the scopes `read_products`, `read_customers` and `read_orders`. Customer and order data is protected customer data, so Shopify may need to approve your app before it can read it. By default an app can read only the last 60 days of orders.

The Admin API version is `2026-10` (`API_VERSION` in `index.ts`). Shopify releases a version every three months and supports each for at least 12 months, so update it before it ends.

## Not yet supported

These are things this example needs and the current definition types cannot say. Nothing was invented to cover them.

- **`customers/data_request`.** It asks you to send a customer's data to the shop owner. The erasure operations only delete or clear, so mapping this topic to one would destroy the data it asks for. It is stored as an event and nothing acts on it. Handle it with a hook through `events.handlers` in your own copy.
- **Placeholders inside `variables`.** The refetch sends `gid://shopify/Product/{id}` as a GraphQL variable. The contract lists templates for paths, URLs and form values, not request variables.
- **Variants on a refetch or first copy of a product.** A request shape has `map` but no way to map `children`, so the product's own first copy and refetch fill the product table only. Variants come from the variant model's own listing. Options, line items and fulfillments have no listing, so a shop's rows for them start empty and fill as webhooks arrive and rows are refetched.
- **Delete topics from an unsigned shop.** The object is gone, so there is nothing to refetch (contract section 8, open question). A `products/delete` from a shop with no stored connection is refused with `unknown_tenant`. The privacy topics and `app/uninstalled` are not affected: they read the shop from the signed body.
- **Nightly changes and sweeps.** `changes` is not declared. Add `changes: { style: "updated-since", ... }` per model when that part of the server is built.
- **Token exchange body encoding.** The definition describes the request as a form. The Shopify page does not say which content type it expects.

## Checked against Shopify's documentation

- Session token claims and HS256: https://shopify.dev/docs/apps/build/authentication-authorization/session-tokens
- Token exchange, expiring offline tokens: https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/token-exchange
- Refresh request and its 401: https://shopify.dev/docs/apps/build/authentication-authorization/implement-token-exchange
- Swapping an old token that never expires: https://shopify.dev/docs/apps/build/authentication-authorization/migrate-to-expiring-offline-access-tokens
- Webhook HMAC and dedup by webhook id: https://shopify.dev/docs/apps/build/webhooks/subscribe/https
- Webhook headers and topic form: https://shopify.dev/docs/apps/build/webhooks/delivery-structure
- Mandatory privacy topics: https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance
- Webhook topics and payloads: https://shopify.dev/docs/api/webhooks
- API versions: https://shopify.dev/docs/api/usage/versioning
- Endpoint and access token header: https://shopify.dev/docs/api/admin-graphql
- Query cost in the response: https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits
