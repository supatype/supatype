# Shopify starter

An embedded Shopify admin app on Supatype: App Bridge sign-in, token exchange, the `shopify`
integration definition, synced product rows and a Polaris page, all served from one Supatype
project.

## What is in it

- `integrations/shopify/index.ts`: a copy of the repository's
  [`integrations/shopify`](https://github.com/supatype/supatype/tree/main/integrations/shopify)
  definition. It verifies Shopify App Bridge session tokens, trades them for expiring offline access
  tokens, renews them, verifies webhooks and maps synced models.
- `schema/`: the nine synced Shopify models from that definition, with `shopify_products` readable
  by a signed-in user whose `app_metadata.shop` matches the row's `shop`. The other models stay
  service-role only; add the same shop rule to any other table your screens need.
- `src/shopify.ts`: asks App Bridge for `shopify.idToken()` and posts the token to
  `/auth/v1/token?grant_type=token_exchange`.
- `src/supatype.ts`: creates the typed client from `supatype/generated/client.ts`. The session is
  kept in memory and exchanged fresh on each load, so no merchant session is stored in the iframe.
- `src/App.tsx`: Polaris UI listing the signed-in shop and its synced products.
- `supatype.config.ts`: `app.mode = "static"`: Supatype serves the built Vite app and the API on one
  origin, so there is no CORS.

## Setup

Running this outside the repo? See [Running an example](../README.md#running-an-example).

From the monorepo root:

```bash
pnpm install
pnpm build          # the CLI and the libraries run from their dist/
```

Create a Shopify app in the Shopify Developer Dashboard with `embedded = true` and these settings,
following the [Shopify integration guide](https://github.com/supatype/supatype/blob/main/integrations/shopify/README.md):

- Application URL: the public HTTPS URL of this Supatype project (for a deployed project,
  `supatype deploy` prints it)
- Redirect URL: `<project-url>/auth/callback`
- Scopes: `read_products` (add scopes for any other synced models you read from the client)
- Webhook topics: `products/create`, `products/update`, `products/delete` and the three mandatory
  compliance topics, pointing at `<project-url>/events/v1/shopify`

Put the Shopify app credentials in `examples/shopify/.env`:

```bash
SHOPIFY_CLIENT_ID=your-client-id
SHOPIFY_CLIENT_SECRET=your-client-secret
VITE_SHOPIFY_API_KEY=your-client-id
```

`VITE_SHOPIFY_API_KEY` is the same client id. It fills the `shopify-api-key` meta tag App Bridge
reads when Vite builds `index.html`.

## Run it

```bash
cd examples/shopify
pnpm keys           # mints the Supatype keys into .env if they are not there yet
pnpm build          # this example's Vite build into ./dist
pnpm dev            # starts the stack and pushes the schema and integration definition
```

Open the Supatype project URL inside Shopify Admin by installing the app on a development store.
`pnpm dev` listens on localhost, where Shopify cannot install the app; for a real store deploy
first:

```bash
supatype link --project <cloud-project>
supatype deploy --yes
```

Then install the app from the Developer Dashboard and open it. The first sign-in runs Shopify token
exchange, stores the shop's offline key, runs the first copy of products and renders them in the
Polaris page.

## Tests

`pnpm test` runs the unit tests for the token exchange helper.

The live-stack test needs no Shopify account or store. It builds the example, starts the Supatype
stack with the Shopify integration definition, runs a mock Shopify HTTPS server on the compose
network, signs in with a signed App Bridge session token, and asserts token exchange, the stored
key, the first copy of a product, shop scoped reads, a signed product webhook refetching and
updating the row, a forged webhook being refused and a duplicate delivery being ignored:

```bash
# from the monorepo root, after pnpm build
bash tests/integration/scripts/shopify-e2e.sh
```

## What is not included

The starter is the embedded admin path. Shopify billing pages, app extensions (theme, checkout,
admin UI or Shopify Functions) and the `customers/data_request` export handler are separate:
see the [integration notes](https://github.com/supatype/supatype/blob/main/integrations/shopify/README.md).
