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
import { changedTerms, isSet, problem } from "../shared/discount-terms.js"
import { minorOrRefusal } from "../shared/money.js"
import { restRead } from "../shared/rest.js"
import { idempotencyKey, stripeGet, stripePath, stripePost } from "../shared/stripe.js"
import { list, record, text } from "../shared/values.js"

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
  const stripeId = await catalogue.stripeProductOf(ctx, productId)
  return stripeId === null
    ? { reject: "That product is not in Stripe yet" }
    : { form: { "applies_to[products][0]": stripeId } }
}

async function coupon(ctx: FunctionContext, row: Row, prefix: string): Promise<catalogue.Made> {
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
  return catalogue.madeBy(await stripePost(ctx.env, "coupons", form, await idempotencyKey(`coupon-${prefix}`, form)))
}

/**
 * The coupon holds the discount and the promotion code is what a buyer types. The id kept is the code's.
 * Every code starts switched off: this runs before the row is saved, and before the database has checked
 * who is saving, so only afterChange makes a code work. `used` counts the uses of the codes it replaces.
 */
async function create(ctx: FunctionContext, row: Row, prefix: string, used: number): Promise<catalogue.Made> {
  const wrong = problem(row)
  if (wrong !== null) return { reject: wrong }
  const made = await coupon(ctx, row, prefix)
  if ("reject" in made) return made
  const form = {
    "promotion[type]": "coupon",
    "promotion[coupon]": made.id,
    code: String(row["code"]),
    active: "false",
    "metadata[used_before]": String(used),
    ...(isSet(row["max_uses"]) && { max_redemptions: String(Number(row["max_uses"]) - used) }),
    ...(isSet(row["ends_at"]) && { expires_at: String(Math.floor(Date.parse(String(row["ends_at"])) / 1000)) }),
  }
  const key = await idempotencyKey(`code-${prefix}`, form)
  return catalogue.madeBy(await stripePost(ctx.env, "promotion_codes", form, key))
}

async function taken(ctx: FunctionContext, code: string): Promise<string | null> {
  const answer = await stripeGet(ctx.env, `promotion_codes?active=true&limit=1&code=${encodeURIComponent(code)}`)
  if (!answer.ok) return answer.reason
  return list(answer.body["data"]).length === 0 ? null : "Stripe said: that code is already in use"
}

async function createNew(ctx: FunctionContext, row: Row, id: string): Promise<catalogue.Made> {
  const used = await taken(ctx, String(row["code"] ?? ""))
  return used === null ? create(ctx, row, `${id}-new`, 0) : { reject: used }
}

/** Uses so far, across every Stripe code this row has had. Refuses when the limit leaves none. */
async function usedUp(ctx: FunctionContext, oldId: string | null, next: Row): Promise<number | { reject: string }> {
  if (oldId === null) return 0
  const answer = await stripeGet(ctx.env, stripePath("promotion_codes", oldId))
  if (!answer.ok) return { reject: answer.reason }
  const earlier = Number(record(answer.body["metadata"])["used_before"] ?? 0)
  const used = earlier + Number(answer.body["times_redeemed"] ?? 0)
  if (!isSet(next["max_uses"]) || Number(next["max_uses"]) > used) return used
  return { reject: `This code has been used ${used} times. Set its limit above ${used} to change it` }
}

/** Stripe allows one live code of a name, whatever its case. */
const renamed = (old: Row, next: Row): boolean =>
  String(old["code"]).toLowerCase() !== String(next["code"]).toLowerCase()

const switchesOn = (old: Row, next: Row): boolean => old["active"] !== true && next["active"] === true

/**
 * The new code is made first, switched off, so a refusal changes nothing. The old one is switched off
 * next. If the save then fails, the shop has lost a code until it is saved again, which is better than a
 * code working that no row shows.
 */
async function replace(ctx: FunctionContext, old: Row, patch: Row): Promise<BeforeChangeVerdict> {
  const next = { ...old, ...patch }
  const oldId = text(old["stripe_id"])
  const clash = renamed(old, next) || switchesOn(old, next) ? await taken(ctx, String(next["code"])) : null
  const wrong = problem(next) ?? clash
  if (wrong !== null) return { reject: wrong }
  const used = await usedUp(ctx, oldId, next)
  if (typeof used !== "number") return used
  const made = await create(ctx, next, `${String(old["id"])}-${oldId ?? "none"}`, used)
  if ("reject" in made) return made
  if (oldId !== null && old["active"] === true) {
    const off = await catalogue.setActive(ctx.env, "promotion_codes", oldId, false)
    if ("reject" in off) return off
  }
  return { patch: { ...patch, stripe_id: made.id } }
}

/** Switching off happens now. Switching on waits for the row to be saved. */
async function toggle(ctx: FunctionContext, old: Row, next: Row): Promise<BeforeChangeVerdict> {
  const oldId = text(old["stripe_id"])
  if (next["active"] === old["active"] || oldId === null) return {}
  if (next["active"] !== true) return catalogue.setActive(ctx.env, "promotion_codes", oldId, false)
  const clash = await taken(ctx, String(next["code"]))
  return clash === null ? {} : { reject: clash }
}

async function update(ctx: Extract<BeforeChangeContext, { operation: "update" }>): Promise<BeforeChangeVerdict> {
  const found = await catalogue.changingOne(ctx, "discount code")
  if ("reject" in found) return found
  const next = { ...found.row, ...ctx.patch }
  return changedTerms(found.row, next) ? replace(ctx, found.row, ctx.patch) : toggle(ctx, found.row, next)
}

async function beforeChange(ctx: BeforeChangeContext): Promise<BeforeChangeVerdict> {
  const refusal = catalogue.notConnected(ctx.env)
  if (refusal !== null) return refusal
  if (ctx.operation === "update") return update(ctx)
  return catalogue.insertEach(ctx.rows, (row, id) => createNew(ctx, row, id))
}

/**
 * Makes Stripe match the saved row. The message can be late or repeated, so what is applied is the row
 * as it is now: nothing for a row that has gone or has moved to another code.
 */
async function settle(ctx: FunctionContext, row: Row, old: Row | undefined): Promise<void> {
  const id = text(row["stripe_id"])
  const before = text(old?.["stripe_id"])
  if (before !== null && before !== id) await catalogue.switchInStripe(ctx.env, "promotion_codes", [before], false)
  if (id === null || (before === id && old?.["active"] === row["active"])) return
  const path = `stripe_discounts?id=eq.${encodeURIComponent(String(row["id"]))}&select=stripe_id,active`
  const [now] = await restRead(ctx, path)
  if (now?.["stripe_id"] !== id) return
  await catalogue.switchInStripe(ctx.env, "promotion_codes", [id], now["active"] === true)
}

async function afterChange(ctx: AfterChangeContext): Promise<void> {
  const old = ctx.operation === "update" ? ctx.old : undefined
  for (const [i, row] of (ctx.rows ?? []).entries()) await settle(ctx, row, old?.[i])
}

async function beforeDelete(ctx: BeforeDeleteContext): Promise<BeforeDeleteVerdict> {
  return catalogue.switchOffBeforeDelete(ctx, "discount code", "promotion_codes")
}

export default hooks({ beforeChange, afterChange, beforeDelete })
