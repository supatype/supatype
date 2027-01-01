import {
  hooks,
  type BeforeChangeContext,
  type BeforeChangeVerdict,
  type BeforeDeleteContext,
  type BeforeDeleteVerdict,
} from "../_supatype/hooks.ts"
import { changing, insertEach, notConnected, switchOffBeforeDelete } from "../shared/catalogue.js"
import type { FunctionContext, Row } from "../shared/context.js"
import { makeProduct } from "../shared/make.js"
import { restRead } from "../shared/rest.js"
import { stripePath, stripePost } from "../shared/stripe.js"
import { text } from "../shared/values.js"

/** Only what Stripe keeps a copy of. An empty description clears Stripe's. */
function changes(patch: Row): Record<string, string> {
  const form: Record<string, string> = {}
  if (patch["name"] !== undefined) form["name"] = String(patch["name"])
  if (patch["active"] !== undefined) form["active"] = String(patch["active"])
  if (patch["description"] !== undefined) form["description"] = String(patch["description"] ?? "")
  return form
}

async function update(ctx: Extract<BeforeChangeContext, { operation: "update" }>): Promise<BeforeChangeVerdict> {
  const form = changes(ctx.patch)
  if (Object.keys(form).length === 0) return {}
  const found = await changing(ctx, "product")
  if ("reject" in found) return found
  for (const row of found.rows) {
    const id = text(row["stripe_id"])
    if (id === null) continue
    const answer = await stripePost(ctx, stripePath("products", id), form)
    if (!answer.ok) return { reject: answer.reason }
  }
  return {}
}

async function beforeChange(ctx: BeforeChangeContext): Promise<BeforeChangeVerdict> {
  const refusal = await notConnected(ctx)
  if (refusal !== null) return refusal
  if (ctx.operation === "update") return update(ctx)
  return insertEach(ctx, "stripe_products", ctx.rows, (row, id) => makeProduct(ctx, row, id))
}

/**
 * The database would refuse to delete a product that is still pointed at, and by then Stripe would have
 * been told, so it is refused here first.
 */
async function stillUsed(ctx: FunctionContext, product: Row): Promise<string | null> {
  const filter = `product_id=eq.${encodeURIComponent(String(product["id"]))}&select=id&limit=1`
  if ((await restRead(ctx, `stripe_prices?${filter}`)).length > 0) return "Delete this product's prices first"
  const codes = await restRead(ctx, `stripe_discounts?${filter}`)
  return codes.length > 0 ? "Delete this product's discount codes first" : null
}

async function beforeDelete(ctx: BeforeDeleteContext): Promise<BeforeDeleteVerdict> {
  return switchOffBeforeDelete(ctx, "product", "products", (row) => stillUsed(ctx, row))
}

export default hooks({ beforeChange, beforeDelete })
