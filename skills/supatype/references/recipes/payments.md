# Payments

On a project run with the `supatype` CLI, use the `@supatype/stripe` package. It brings the product,
price and payment tables, checkout, a billing page and the signed webhook, so access rules can unlock
things for people who paid. Follow `node_modules/@supatype/stripe/README.md` after
`npm install @supatype/stripe`.

A Supatype Cloud project changed through the MCP or an app builder cannot use the package yet. There,
use the provider's hosted checkout page, created by a function, so no card details touch the app. Ask
the person to set `STRIPE_SECRET_KEY`. Keep the price on the server: a price sent by the browser can
be changed.

`supatype/functions/checkout/index.ts`:

```ts
interface Context {
  env: Record<string, string | undefined>
}

const PRICES = new Map([["pro", "price_replace_me"]])

export default async function checkout(req: Request, ctx: Context): Promise<Response> {
  const key = ctx.env["STRIPE_SECRET_KEY"]
  const site = ctx.env["SITE_ADDRESS"]
  if (key === undefined || site === undefined) return Response.json({ message: "Payments are not set up" }, { status: 500 })
  const input: unknown = await req.json()
  const plan = typeof input === "object" && input !== null && "plan" in input ? String(input.plan) : ""
  const price = PRICES.get(plan)
  if (price === undefined) return Response.json({ message: "No such plan" }, { status: 400 })
  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: new URLSearchParams({
      mode: "payment",
      "line_items[0][price]": price,
      "line_items[0][quantity]": "1",
      success_url: `${site}/paid`,
      cancel_url: `${site}/`,
    }),
  })
  const session: unknown = await res.json()
  const url = typeof session === "object" && session !== null && "url" in session ? session.url : null
  return typeof url === "string" ? Response.json({ url }) : Response.json({ message: "Checkout failed" }, { status: 502 })
}
```

`src/buy.ts`:

```ts
import { supatype } from "./supatype"

export async function buy(plan: string): Promise<void> {
  const { data, error } = await supatype.functions.invoke("checkout", { body: { plan } })
  if (error !== null) throw new Error(error.message)
  if (typeof data === "object" && data !== null && "url" in data) window.location.assign(String(data.url))
}
```

Landing on `/paid` proves nothing. Unlocking something after payment needs the provider's signed
webhook and a write the buyer cannot make, which needs the service role: tell the person that part
is not something an app builder can do.
