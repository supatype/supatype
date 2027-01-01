import {
  hooks,
  type AfterChangeContext,
  type BeforeChangeContext,
  type BeforeChangeVerdict,
  type BeforeDeleteContext,
  type BeforeDeleteVerdict,
} from "../_supatype/hooks.ts"
import * as catalogue from "../shared/catalogue.js"
import type { FunctionContext, Row } from "../shared/context.js"
import { minorOrRefusal, toMinorUnits } from "../shared/money.js"
import { idempotencyKey, stripePost } from "../shared/stripe.js"
import { text } from "../shared/values.js"

/** `after` is the price being replaced, so going back to an old amount makes a new Stripe price. */
async function create(ctx: FunctionContext, row: Row, id: string, after: string): Promise<catalogue.Made> {
  const currency = String(row["currency"])
  const amount = minorOrRefusal(row["amount"], currency)
  if ("reject" in amount) return amount
  const product = await catalogue.stripeProductOf(ctx, row["product_id"])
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
  return catalogue.madeBy(await stripePost(ctx.env, "prices", form, await idempotencyKey(`price-${id}-${after}`, form)))
}

/** What Stripe cannot change on a price once it is made. */
function termsOf(row: Row): string {
  const currency = String(row["currency"])
  const amount = toMinorUnits(row["amount"], currency) ?? String(row["amount"])
  return [amount, currency, row["every"], row["product_id"]].join("|")
}

async function update(ctx: Extract<BeforeChangeContext, { operation: "update" }>): Promise<BeforeChangeVerdict> {
  const found = await catalogue.changingOne(ctx, "price")
  if ("reject" in found) return found
  const old = found.row
  const next = { ...old, ...ctx.patch }
  const oldId = text(old["stripe_id"])
  if (termsOf(next) !== termsOf(old)) {
    const made = await create(ctx, next, String(old["id"]), oldId ?? "none")
    return "reject" in made ? made : { patch: { ...ctx.patch, stripe_id: made.id } }
  }
  if (next["active"] === old["active"] || oldId === null) return {}
  return catalogue.setActive(ctx.env, "prices", oldId, next["active"] === true)
}

async function beforeChange(ctx: BeforeChangeContext): Promise<BeforeChangeVerdict> {
  const refusal = catalogue.notConnected(ctx.env)
  if (refusal !== null) return refusal
  if (ctx.operation === "update") return update(ctx)
  return catalogue.insertEach(ctx.rows, (row, id) => create(ctx, row, id, "new"))
}

/** Retired only once the new price is saved, so a failed save never leaves the old one switched off. */
async function afterChange(ctx: AfterChangeContext): Promise<void> {
  if (ctx.operation !== "update") return
  const replaced = (ctx.old ?? []).filter((old, i) => old["stripe_id"] !== ctx.rows?.[i]?.["stripe_id"])
  await catalogue.switchInStripe(ctx.env, "prices", replaced.map((row) => row["stripe_id"]), false)
}

async function beforeDelete(ctx: BeforeDeleteContext): Promise<BeforeDeleteVerdict> {
  return catalogue.switchOffBeforeDelete(ctx, "price", "prices")
}

export default hooks({ beforeChange, afterChange, beforeDelete })
