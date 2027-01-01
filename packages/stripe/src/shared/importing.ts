// Brings in the products and prices a Stripe account had before it was connected.
import { rowHolding } from "./catalogue.js"
import type { FunctionContext, Row } from "./context.js"
import { bodyOf } from "./fetched.js"
import { CURRENCIES, fromMinorUnits } from "./money.js"
import { RestError, restWrite } from "./rest.js"
import { stripePath, stripePost, type Resource } from "./stripe.js"
import { record, text } from "./values.js"

/** One that carries a row's id was made by this project, or by another one on the same Stripe account. */
const isOurs = (object: Row): boolean => text(record(object["metadata"])["supatype_id"]) !== null

/** A row that the database will not take is left out, so that one odd product cannot stop all the others. */
async function added(ctx: FunctionContext, table: string, row: Row): Promise<Row | undefined> {
  try {
    return (await restWrite(ctx, table, { method: "POST", body: row }))[0]
  } catch (error) {
    if (!(error instanceof RestError) || error.status >= 500) throw error
    console.error(`${String(row["stripe_id"])} was not copied in: ${error.message}`)
    return undefined
  }
}

/** The row is found again if an earlier try got as far as saving it. */
async function bringIn(ctx: FunctionContext, resource: Resource, table: string, row: Row): Promise<void> {
  const stripeId = String(row["stripe_id"])
  const id = (await rowHolding(ctx, table, stripeId)) ?? text((await added(ctx, table, row))?.["id"])
  if (id !== null) bodyOf(await stripePost(ctx, stripePath(resource, stripeId), { "metadata[supatype_id]": id }))
}

export async function importProduct(ctx: FunctionContext, product: Row): Promise<void> {
  if (isOurs(product) || product["active"] !== true) return
  const row = { name: product["name"], description: text(product["description"]), active: true, stripe_id: product["id"] }
  await bringIn(ctx, "products", "stripe_products", row)
}

/** How often a price is charged, or null for a way of charging that a price here cannot say. */
function everyOf(price: Row): string | null {
  if (price["type"] === "one_time") return "once"
  const { interval, interval_count: count, usage_type: usage } = record(price["recurring"])
  return count === 1 && usage === "licensed" && (interval === "month" || interval === "year") ? interval : null
}

/** Null for a price with tiers, one the buyer names, one in fractions of a penny, or one in another currency. */
function priceRow(price: Row, productId: string): Row | null {
  const minor = price["unit_amount"]
  const currency = CURRENCIES.find((code) => code === price["currency"])
  const every = everyOf(price)
  const plain = price["billing_scheme"] === "per_unit" && (price["transform_quantity"] ?? null) === null
  if (!plain || typeof minor !== "number" || currency === undefined || every === null) return null
  const amount = fromMinorUnits(minor, currency)
  return { product_id: productId, amount, currency, every, active: price["active"] === true, stripe_id: price["id"] }
}

export async function importPrice(ctx: FunctionContext, price: Row): Promise<void> {
  if (isOurs(price)) return
  const productId = await rowHolding(ctx, "stripe_products", String(price["product"]))
  const row = productId === null ? null : priceRow(price, productId)
  if (row !== null) await bringIn(ctx, "prices", "stripe_prices", row)
}
