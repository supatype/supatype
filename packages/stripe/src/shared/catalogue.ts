// What the product, price and discount hooks share.
import type { BeforeChangeVerdict, BeforeDeleteContext, BeforeDeleteVerdict, PreviousRows } from "../_supatype/hooks.ts"
import type { FunctionContext, Row } from "./context.js"
import { stripeKey } from "./key.js"
import { restRead, restWrite } from "./rest.js"
import { stripePath, stripePost, type Resource, type StripeAnswer } from "./stripe.js"
import { text } from "./values.js"

export type Made = { id: string } | { reject: string }

export function madeBy(answer: StripeAnswer): Made {
  if (!answer.ok) return { reject: answer.reason }
  const id = text(answer.body["id"])
  return id === null ? { reject: "Stripe answered without an id" } : { id }
}

/** Refuses the save before anything is read or sent. */
export async function notConnected(ctx: FunctionContext): Promise<{ reject: string } | null> {
  const held = await stripeKey(ctx)
  return "key" in held ? null : { reject: held.reason }
}

export async function rowOf(ctx: FunctionContext, table: string, id: string): Promise<Row | null> {
  return (await restRead(ctx, `${table}?id=eq.${id}&select=*`))[0] ?? null
}

/** Only while the row still names `old`, as someone may be saving it now. */
export async function pointAt(ctx: FunctionContext, table: string, id: string, old: string | null, stripeId: string): Promise<void> {
  const still = old === null ? "is.null" : `eq.${encodeURIComponent(old)}`
  await restWrite(ctx, `${table}?id=eq.${id}&stripe_id=${still}`, { method: "PATCH", body: { stripe_id: stripeId } })
}

/** Whether a row holds this Stripe record already. */
export async function rowHolding(ctx: FunctionContext, table: string, stripeId: string): Promise<string | null> {
  const [held] = await restRead(ctx, `${table}?stripe_id=eq.${encodeURIComponent(stripeId)}&select=id&limit=1`)
  return text(held?.["id"])
}

/**
 * Makes each new row in Stripe first, so a row Stripe refuses is never saved. One that names a Stripe
 * record no row has was copied in from Stripe, and is saved as it is. One that names a record another row
 * has is that row duplicated in Studio, and needs a record of its own.
 */
export async function insertEach(
  ctx: FunctionContext,
  table: string,
  rows: Row[],
  make: (row: Row, id: string) => Promise<Made>,
): Promise<BeforeChangeVerdict> {
  const saved: Row[] = []
  for (const row of rows) {
    const id = text(row["id"]) ?? crypto.randomUUID()
    const named = text(row["stripe_id"])
    const copiedIn = named !== null && (await rowHolding(ctx, table, named)) === null
    const made = copiedIn ? { id: named } : await make(row, id)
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

export async function setActive(ctx: FunctionContext, resource: Resource, id: string, active: boolean): Promise<BeforeChangeVerdict> {
  const answer = await stripePost(ctx, stripePath(resource, id), { active: String(active) })
  return answer.ok ? {} : { reject: answer.reason }
}

/**
 * For after-hooks, which cannot refuse: a failure throws, so it is logged and tried again. One that Stripe
 * does not have is off already, as after connecting another account.
 */
export async function switchInStripe(ctx: FunctionContext, resource: Resource, stripeIds: unknown[], active: boolean): Promise<void> {
  for (const value of stripeIds) {
    const id = text(value)
    if (id === null) continue
    const answer = await stripePost(ctx, stripePath(resource, id), { active: String(active) })
    if (!answer.ok && (active || answer.status !== 404)) throw new Error(answer.reason)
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
    const answer = await stripePost(ctx, stripePath(resource, id), { active: "false" })
    if (!answer.ok && answer.status !== 404) return { reject: answer.reason }
  }
  return {}
}
