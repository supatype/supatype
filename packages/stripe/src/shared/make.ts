// Makes a row of ours in Stripe. The product and price hooks do it on a save, and the nightly check does
// it for a row whose Stripe account does not have it.
import { madeBy, stripeProductOf, type Made } from "./catalogue.js"
import type { FunctionContext, Row } from "./context.js"
import { minorOrRefusal } from "./money.js"
import { idempotencyKey, stripePost } from "./stripe.js"
import { text } from "./values.js"

/** `after` is the record being replaced, so Stripe does not answer with that one again. */
export async function makeProduct(ctx: FunctionContext, row: Row, id: string, after = "new"): Promise<Made> {
  const description = text(row["description"])
  const form = {
    name: text(row["name"]) ?? "",
    active: String(row["active"] ?? true),
    ...(description !== null && { description }),
    "metadata[supatype_id]": id,
  }
  return madeBy(await stripePost(ctx, "products", form, await idempotencyKey(`product-${id}-${after}`, form)))
}

/** `after` is the price being replaced, so going back to an old amount makes a new Stripe price. */
export async function makePrice(ctx: FunctionContext, row: Row, id: string, after: string): Promise<Made> {
  const currency = String(row["currency"])
  const amount = minorOrRefusal(row["amount"], currency)
  if ("reject" in amount) return amount
  const product = await stripeProductOf(ctx, row["product_id"])
  if (product === null) return { reject: "That product is not in Stripe yet" }
  const every = String(row["every"])
  const form = {
    product,
    currency,
    unit_amount: amount.minor,
    active: String(row["active"] ?? true),
    ...(every !== "once" && { "recurring[interval]": every }),
    "metadata[supatype_id]": id,
  }
  return madeBy(await stripePost(ctx, "prices", form, await idempotencyKey(`price-${id}-${after}`, form)))
}
