// Brings in the products and prices a Stripe account had before it was connected.
import { pointAt, rowHolding, rowOf, stripeProductOf } from "./catalogue.js"
import type { FunctionContext, Row } from "./context.js"
import { bodyOf, current } from "./fetched.js"
import { chargesTheSame, priceRow } from "./price-terms.js"
import { restWrite } from "./rest.js"
import { stripePath, stripePost, type Resource } from "./stripe.js"
import { record, text, uuid } from "./values.js"

/** Set on one that was made by this project, or by another one on the same Stripe account. */
const markOn = (object: Row): string | null => text(record(object["metadata"])["supatype_id"])

/** The row is found again if an earlier try got as far as saving it. */
async function bringIn(ctx: FunctionContext, resource: Resource, table: string, row: Row): Promise<void> {
  const stripeId = String(row["stripe_id"])
  const held = await rowHolding(ctx, table, stripeId)
  const id = held ?? text((await restWrite(ctx, table, { method: "POST", body: row }))[0]?.["id"])
  if (id !== null) bodyOf(await stripePost(ctx, stripePath(resource, stripeId), { "metadata[supatype_id]": id }))
}

/**
 * Going back to an account that was connected before: a row whose record this account does not have points
 * again at the one it was made as here, so that no second one is made.
 */
async function takeBack(
  ctx: FunctionContext,
  resource: Resource,
  table: string,
  object: Row,
  fits: (row: Row) => Promise<boolean>,
): Promise<void> {
  const id = uuid(markOn(object))
  const row = id === null ? null : await rowOf(ctx, table, id)
  if (id === null || row === null) return
  const held = text(row["stripe_id"])
  if (held === object["id"] || (held !== null && (await current(ctx, stripePath(resource, held))) !== null)) return
  if (await fits(row)) await pointAt(ctx, table, id, held, String(object["id"]))
}

export async function importProduct(ctx: FunctionContext, product: Row): Promise<void> {
  if (markOn(product) !== null) return takeBack(ctx, "products", "stripe_products", product, async () => true)
  if (product["active"] !== true) return
  const row = { name: product["name"], description: text(product["description"]), active: true, stripe_id: product["id"] }
  await bringIn(ctx, "products", "stripe_products", row)
}

export async function importPrice(ctx: FunctionContext, price: Row): Promise<void> {
  if (markOn(price) !== null) {
    // A row has had one price for each amount it was ever set to. Only the one it says now will do.
    return takeBack(ctx, "prices", "stripe_prices", price, async (row) =>
      chargesTheSame(row, price, await stripeProductOf(ctx, row["product_id"])))
  }
  const productId = await rowHolding(ctx, "stripe_products", String(price["product"]))
  const row = productId === null ? null : priceRow(price, productId)
  if (row !== null) await bringIn(ctx, "prices", "stripe_prices", row)
}

/**
 * Switches off a working code that was made for a row which now has another one, as after a time connected to
 * another account. No row shows such a code, so nobody could switch it off in Studio.
 */
export async function retireCode(ctx: FunctionContext, code: Row): Promise<void> {
  const id = uuid(markOn(code))
  const row = id === null ? null : await rowOf(ctx, "stripe_discounts", id)
  if (row === null || row["stripe_id"] === code["id"]) return
  bodyOf(await stripePost(ctx, stripePath("promotion_codes", String(code["id"])), { active: "false" }))
}
