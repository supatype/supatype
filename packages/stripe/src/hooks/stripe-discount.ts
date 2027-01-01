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
import { makeCode } from "../shared/make-code.js"
import { restRead } from "../shared/rest.js"
import { stripeGet, stripePath } from "../shared/stripe.js"
import { list, record, text } from "../shared/values.js"

async function taken(ctx: FunctionContext, code: string): Promise<string | null> {
  const answer = await stripeGet(ctx, `promotion_codes?active=true&limit=1&code=${encodeURIComponent(code)}`)
  if (!answer.ok) return answer.reason
  return list(answer.body["data"]).length === 0 ? null : "Stripe said: that code is already in use"
}

async function createNew(ctx: FunctionContext, row: Row, id: string): Promise<catalogue.Made> {
  const used = await taken(ctx, String(row["code"] ?? ""))
  return used === null ? makeCode(ctx, row, `${id}-new`, 0) : { reject: used }
}

/** Uses so far, across every Stripe code this row has had. Refuses when the limit leaves none. */
async function usedUp(ctx: FunctionContext, oldId: string | null, next: Row): Promise<number | { reject: string }> {
  if (oldId === null) return 0
  const answer = await stripeGet(ctx, stripePath("promotion_codes", oldId))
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
  const made = await makeCode(ctx, next, `${String(old["id"])}-${oldId ?? "none"}`, used)
  if ("reject" in made) return made
  if (oldId !== null && old["active"] === true) {
    const off = await catalogue.setActive(ctx, "promotion_codes", oldId, false)
    if ("reject" in off) return off
  }
  return { patch: { ...patch, stripe_id: made.id } }
}

/** Switching off happens now. Switching on waits for the row to be saved. */
async function toggle(ctx: FunctionContext, old: Row, next: Row): Promise<BeforeChangeVerdict> {
  const oldId = text(old["stripe_id"])
  if (next["active"] === old["active"] || oldId === null) return {}
  if (next["active"] !== true) return catalogue.setActive(ctx, "promotion_codes", oldId, false)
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
  const refusal = await catalogue.notConnected(ctx)
  if (refusal !== null) return refusal
  if (ctx.operation === "update") return update(ctx)
  return catalogue.insertEach(ctx, "stripe_discounts", ctx.rows, (row, id) => createNew(ctx, row, id))
}

/**
 * Makes Stripe match the saved row. The message can be late or repeated, so what is applied is the row
 * as it is now: nothing for a row that has gone or has moved to another code.
 */
async function settle(ctx: FunctionContext, row: Row, old: Row | undefined): Promise<void> {
  const id = text(row["stripe_id"])
  const before = text(old?.["stripe_id"])
  if (before !== null && before !== id) await catalogue.switchInStripe(ctx, "promotion_codes", [before], false)
  if (id === null || (before === id && old?.["active"] === row["active"])) return
  const path = `stripe_discounts?id=eq.${encodeURIComponent(String(row["id"]))}&select=stripe_id,active`
  const [now] = await restRead(ctx, path)
  if (now?.["stripe_id"] !== id) return
  await catalogue.switchInStripe(ctx, "promotion_codes", [id], now["active"] === true)
}

async function afterChange(ctx: AfterChangeContext): Promise<void> {
  const old = ctx.operation === "update" ? ctx.old : undefined
  for (const [i, row] of (ctx.rows ?? []).entries()) await settle(ctx, row, old?.[i])
}

async function beforeDelete(ctx: BeforeDeleteContext): Promise<BeforeDeleteVerdict> {
  return catalogue.switchOffBeforeDelete(ctx, "discount code", "promotion_codes")
}

export default hooks({ beforeChange, afterChange, beforeDelete })
