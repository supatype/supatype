// What the product, price and discount hooks share.
import type { BeforeChangeVerdict, BeforeDeleteContext, BeforeDeleteVerdict, PreviousRows } from "../_supatype/hooks.ts"
import type { Env, FunctionContext, Row } from "./context.js"
import { restRead } from "./rest.js"
import { NOT_CONNECTED, stripeKey, stripePath, stripePost, type Resource, type StripeAnswer } from "./stripe.js"
import { text } from "./values.js"

export type Made = { id: string } | { reject: string }

export function madeBy(answer: StripeAnswer): Made {
  if (!answer.ok) return { reject: answer.reason }
  const id = text(answer.body["id"])
  return id === null ? { reject: "Stripe answered without an id" } : { id }
}

/** Refuses the save before anything is read or sent. */
export function notConnected(env: Env): { reject: string } | null {
  return stripeKey(env) === null ? { reject: NOT_CONNECTED } : null
}

/** Makes each new row in Stripe first, so a row Stripe refuses is never saved. */
export async function insertEach(
  rows: Row[],
  make: (row: Row, id: string) => Promise<Made>,
): Promise<BeforeChangeVerdict> {
  const saved: Row[] = []
  for (const row of rows) {
    const id = text(row["id"]) ?? crypto.randomUUID()
    const made = await make(row, id)
    if ("reject" in made) return made
    saved.push({ ...row, id, stripe_id: made.id })
  }
  return { rows: saved }
}

export async function stripeProductOf(ctx: FunctionContext, productId: unknown): Promise<string | null> {
  const id = encodeURIComponent(String(productId))
  const [product] = await restRead(ctx, `stripe_products?id=eq.${id}&select=stripe_id`)
  return text(product?.["stripe_id"])
}

/**
 * The rows a write will change. The server picks them with the caller's own rule, and that is the
 * permission check: a before-hook runs for any request, before the database has refused it.
 */
export async function changing(
  ctx: { readonly previous?: PreviousRows },
  what: string,
): Promise<{ rows: Row[] } | { reject: string }> {
  const found = await ctx.previous?.()
  if (found === undefined || found.rows.length === 0) {
    return { reject: `That ${what} could not be read, so nothing was changed` }
  }
  if (found.truncated) return { reject: `Change fewer ${what}s at once` }
  return { rows: found.rows }
}

export async function changingOne(
  ctx: { readonly previous?: PreviousRows },
  what: string,
): Promise<{ row: Row } | { reject: string }> {
  const found = await changing(ctx, what)
  if ("reject" in found) return found
  const [row, second] = found.rows
  return row === undefined || second !== undefined ? { reject: `Change one ${what} at a time` } : { row }
}

export async function setActive(env: Env, resource: Resource, id: string, active: boolean): Promise<BeforeChangeVerdict> {
  const answer = await stripePost(env, stripePath(resource, id), { active: String(active) })
  return answer.ok ? {} : { reject: answer.reason }
}

/** For after-hooks, which cannot refuse: a failure throws, so it is logged and tried again. */
export async function switchInStripe(env: Env, resource: Resource, stripeIds: unknown[], active: boolean): Promise<void> {
  for (const value of stripeIds) {
    const id = text(value)
    if (id === null) continue
    const answer = await setActive(env, resource, id, active)
    if ("reject" in answer) throw new Error(String(answer["reject"]))
  }
}

/**
 * Switches the rows' Stripe objects off before the rows are deleted, and refuses the delete when Stripe
 * will not. It is done before, because an after-hook is not told the old rows on every server. One that
 * Stripe no longer has needs nothing done.
 */
export async function switchOffBeforeDelete(
  ctx: BeforeDeleteContext,
  what: string,
  resource: Resource,
  allowed: (row: Row) => Promise<string | null> = async () => null,
): Promise<BeforeDeleteVerdict> {
  const found = await changing(ctx, what)
  if ("reject" in found) return found
  for (const row of found.rows) {
    const refusal = await allowed(row)
    if (refusal !== null) return { reject: refusal }
    const id = text(row["stripe_id"])
    if (id === null) continue
    const answer = await stripePost(ctx.env, stripePath(resource, id), { active: "false" })
    if (!answer.ok && answer.status !== 404) return { reject: answer.reason }
  }
  return {}
}
