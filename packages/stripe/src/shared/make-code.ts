// Makes a discount row in Stripe: a coupon and the promotion code a buyer types.
import { madeBy, stripeProductOf, type Made } from "./catalogue.js"
import type { FunctionContext, Row } from "./context.js"
import { isSet, problem } from "./discount-terms.js"
import { minorOrRefusal } from "./money.js"
import { idempotencyKey, stripePost } from "./stripe.js"
import { record } from "./values.js"

type Part = { form: Record<string, string> } | { reject: string }

function worth(row: Row): Part {
  if (isSet(row["percent_off"])) return { form: { percent_off: String(row["percent_off"]) } }
  const currency = String(row["currency"])
  const amount = minorOrRefusal(row["amount_off"], currency)
  return "reject" in amount ? amount : { form: { amount_off: amount.minor, currency } }
}

/** A discount limited to a product that Stripe does not have must not quietly apply to everything. */
async function limit(ctx: FunctionContext, productId: unknown): Promise<Part> {
  if (!isSet(productId)) return { form: {} }
  const stripeId = await stripeProductOf(ctx, productId)
  return stripeId === null
    ? { reject: "That product is not in Stripe yet" }
    : { form: { "applies_to[products][0]": stripeId } }
}

async function coupon(ctx: FunctionContext, row: Row, prefix: string): Promise<Made> {
  const amount = worth(row)
  if ("reject" in amount) return amount
  const product = await limit(ctx, row["product_id"])
  if ("reject" in product) return product
  const lasts = String(row["lasts"] ?? "once")
  const form = {
    ...amount.form,
    ...product.form,
    name: String(row["code"]),
    duration: lasts === "months" ? "repeating" : lasts,
    ...(lasts === "months" && { duration_in_months: String(row["months"]) }),
  }
  return madeBy(await stripePost(ctx, "coupons", form, await idempotencyKey(`coupon-${prefix}`, form)))
}

/** Uses of a Stripe code and of the ones it took the place of. */
export const usesOf = (code: Row): number =>
  Number(record(code["metadata"])["used_before"] ?? 0) + Number(code["times_redeemed"] ?? 0)

/**
 * The coupon holds the discount and the promotion code is what a buyer types. The id kept is the code's.
 * Every code starts switched off: this runs before the row is saved, and before the database has checked
 * who is saving, so only afterChange makes a code work. `after` is the code it replaces, and `used` how often
 * that one and the ones before it were used.
 */
export async function makeCode(ctx: FunctionContext, row: Row, id: string, after: string, used: number): Promise<Made> {
  const wrong = problem(row)
  if (wrong !== null) return { reject: wrong }
  const prefix = `${id}-${after}`
  const made = await coupon(ctx, row, prefix)
  if ("reject" in made) return made
  const form = {
    "promotion[type]": "coupon",
    "promotion[coupon]": made.id,
    code: String(row["code"]),
    active: "false",
    "metadata[supatype_id]": id,
    "metadata[used_before]": String(used),
    ...(isSet(row["max_uses"]) && { max_redemptions: String(Number(row["max_uses"]) - used) }),
    ...(isSet(row["ends_at"]) && { expires_at: String(Math.floor(Date.parse(String(row["ends_at"])) / 1000)) }),
  }
  const key = await idempotencyKey(`code-${prefix}`, form)
  return madeBy(await stripePost(ctx, "promotion_codes", form, key))
}
