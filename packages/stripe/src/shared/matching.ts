// Makes Stripe match the products, prices and codes in Studio, which is in charge of them.
import { pointAt, rowOf, stripeProductOf, type Made } from "./catalogue.js"
import type { FunctionContext, Row } from "./context.js"
import { isSet } from "./discount-terms.js"
import { bodyOf, current, SendAgain } from "./fetched.js"
import { makeCode, usesOf } from "./make-code.js"
import { makePrice, makeProduct } from "./make.js"
import { chargesTheSame } from "./price-terms.js"
import { stripeGet, stripePath, stripePost, type Resource } from "./stripe.js"
import { isRecord, list, record, text } from "./values.js"

export interface Shelf {
  table: string
  resource: Resource
  /** Makes the row in Stripe again. `old` is the record that Stripe does not have. Null when there is no point. */
  remake: (ctx: FunctionContext, row: Row, id: string, old: string) => Promise<Made | null>
  /** Whether Stripe's record can no longer be made to match, and another has to take its place. */
  isOther?: (ctx: FunctionContext, row: Row, found: Row) => Promise<boolean>
  /** What to send Stripe to make its record match the row. Empty when it does. */
  correction: (row: Row, found: Row) => Record<string, string>
}

const activeOf = (row: Row, found: Row): Record<string, string> =>
  row["active"] === found["active"] ? {} : { active: String(row["active"] === true) }

function productCorrection(row: Row, found: Row): Record<string, string> {
  const description = text(row["description"])
  return {
    ...activeOf(row, found),
    ...(row["name"] !== found["name"] && { name: String(row["name"]) }),
    ...(description !== text(found["description"]) && { description: description ?? "" }),
  }
}

/** Stripe switches a code off by itself once it has ended or been used up, and that is not put right. */
function codeCorrection(row: Row, found: Row): Record<string, string> {
  const { expires_at: ends, max_redemptions: most, times_redeemed: used } = found
  const ended = typeof ends === "number" && ends * 1000 <= Date.now()
  const spent = typeof most === "number" && Number(used) >= most
  return found["active"] !== true && (ended || spent) ? {} : activeOf(row, found)
}

const hasEnded = (row: Row): boolean => isSet(row["ends_at"]) && Date.parse(String(row["ends_at"])) <= Date.now()

/** A price waits for its product, which may have been refused. */
async function remakePrice(ctx: FunctionContext, row: Row, id: string, old: string): Promise<Made | null> {
  return (await stripeProductOf(ctx, row["product_id"])) === null ? null : makePrice(ctx, row, id, old)
}

/** As after two edits at once, or one made in the database, where Stripe would go on charging the old amount. */
async function isOtherPrice(ctx: FunctionContext, row: Row, found: Row): Promise<boolean> {
  return !chargesTheSame(row, found, await stripeProductOf(ctx, row["product_id"]))
}

/** Uses this account knows of, for a code that was connected to it before. */
async function usedHere(ctx: FunctionContext, row: Row, id: string): Promise<number> {
  const found = bodyOf(await stripeGet(ctx, `promotion_codes?limit=100&code=${encodeURIComponent(String(row["code"]))}`))
  const ours = list(found["data"]).filter(isRecord).filter((code) => record(code["metadata"])["supatype_id"] === id)
  return Math.max(0, ...ours.map(usesOf))
}

async function remakeCode(ctx: FunctionContext, row: Row, id: string, old: string): Promise<Made | null> {
  if (hasEnded(row)) return null
  const used = await usedHere(ctx, row, id)
  return isSet(row["max_uses"]) && Number(row["max_uses"]) <= used ? null : makeCode(ctx, row, id, old, used)
}

export const SHELVES = {
  products: { table: "stripe_products", resource: "products", remake: makeProduct, correction: productCorrection },
  prices: { table: "stripe_prices", resource: "prices", remake: remakePrice, isOther: isOtherPrice, correction: activeOf },
  codes: { table: "stripe_discounts", resource: "promotion_codes", remake: remakeCode, correction: codeCorrection },
} satisfies Record<string, Shelf>

async function makeAgain(ctx: FunctionContext, shelf: Shelf, row: Row, id: string): Promise<void> {
  const old = text(row["stripe_id"])
  const made = await shelf.remake(ctx, row, id, old ?? "none")
  if (made === null) return
  if ("reject" in made) throw new SendAgain(made.reject, 400)
  await pointAt(ctx, shelf.table, id, old, made.id)
}

export async function match(ctx: FunctionContext, shelf: Shelf, row: Row): Promise<void> {
  const id = String(row["id"])
  const stripeId = text(row["stripe_id"])
  const found = stripeId === null ? null : await current(ctx, stripePath(shelf.resource, stripeId))
  if (stripeId === null || found === null) return makeAgain(ctx, shelf, row, id)
  const isOther = async (now: Row): Promise<boolean> => (await shelf.isOther?.(ctx, now, found)) === true
  if (Object.keys(shelf.correction(row, found)).length === 0 && !(await isOther(row))) return
  // Read again first: someone may have saved it since this page of rows was read.
  const now = await rowOf(ctx, shelf.table, id)
  if (now?.["stripe_id"] !== stripeId) return
  if (await isOther(now)) return makeAgain(ctx, shelf, now, id)
  const form = shelf.correction(now, found)
  if (Object.keys(form).length > 0) bodyOf(await stripePost(ctx, stripePath(shelf.resource, stripeId), form))
}
