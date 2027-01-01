// What a price charges, as a row of ours says it and as Stripe does.
import type { Row } from "./context.js"
import { CURRENCIES, fromMinorUnits, toMinorUnits } from "./money.js"
import { record } from "./values.js"

/** What Stripe cannot change on a price once it is made. */
export function termsOf(row: Row): string {
  const currency = String(row["currency"])
  const amount = toMinorUnits(row["amount"], currency) ?? String(row["amount"])
  return [amount, currency, row["every"], row["product_id"]].join("|")
}

/** How often a price is charged, or null for a way of charging that a price here cannot say. */
function everyOf(price: Row): string | null {
  if (price["type"] === "one_time") return "once"
  const { interval, interval_count: count, usage_type: usage } = record(price["recurring"])
  return count === 1 && usage === "licensed" && (interval === "month" || interval === "year") ? interval : null
}

/** Null for a price with tiers, one the buyer names, one in fractions of a penny, or one in another currency. */
export function priceRow(price: Row, productId: string): Row | null {
  const minor = price["unit_amount"]
  const currency = CURRENCIES.find((code) => code === price["currency"])
  const every = everyOf(price)
  const plain = price["billing_scheme"] === "per_unit" && (price["transform_quantity"] ?? null) === null
  if (!plain || typeof minor !== "number" || currency === undefined || every === null) return null
  const amount = fromMinorUnits(minor, currency)
  return { product_id: productId, amount, currency, every, active: price["active"] === true, stripe_id: price["id"] }
}

/** `product` is what Stripe calls the row's product. */
export function chargesTheSame(row: Row, price: Row, product: string | null): boolean {
  const there = priceRow(price, String(row["product_id"]))
  return there !== null && price["product"] === product && termsOf(there) === termsOf(row)
}
