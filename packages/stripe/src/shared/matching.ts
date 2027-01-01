// Makes Stripe match the products, prices and codes in Studio, which is in charge of them.
import { stripeProductOf, type Made } from "./catalogue.js"
import type { FunctionContext, Row } from "./context.js"
import { isSet } from "./discount-terms.js"
import { current, SendAgain } from "./fetched.js"
import { makeCode } from "./make-code.js"
import { makePrice, makeProduct } from "./make.js"
import { restRead, restWrite } from "./rest.js"
import { stripePath, stripePost, type Resource } from "./stripe.js"
import { text } from "./values.js"

export interface Shelf {
  table: string
  resource: Resource
  /** Makes the row in Stripe again. `old` is the record that Stripe does not have. Null when there is no point. */
  remake: (ctx: FunctionContext, row: Row, id: string, old: string) => Promise<Made | null>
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

export const SHELVES = {
  products: { table: "stripe_products", resource: "products", remake: makeProduct, correction: productCorrection },
  prices: { table: "stripe_prices", resource: "prices", remake: remakePrice, correction: activeOf },
  codes: {
    table: "stripe_discounts",
    resource: "promotion_codes",
    remake: async (ctx, row, id, old) => (hasEnded(row) ? null : makeCode(ctx, row, `${id}-${old}`, 0)),
    correction: codeCorrection,
  },
} satisfies Record<string, Shelf>

/** Stripe refusing one row is logged, and the rest go on. Stripe being unreachable stops them all for now. */
function giveUpOn(shelf: Shelf, id: string, reason: string, status = 400): void {
  if (status === 0 || status === 401 || status === 403 || status === 429 || status >= 500) throw new SendAgain(reason, status)
  console.error(`${shelf.table} ${id} could not be put right in Stripe: ${reason}`)
}

/** The row is only changed while it still names the record that is gone, as someone may be saving it now. */
async function makeAgain(ctx: FunctionContext, shelf: Shelf, row: Row, id: string): Promise<void> {
  const old = text(row["stripe_id"])
  const made = await shelf.remake(ctx, row, id, old ?? "none")
  if (made === null) return
  if ("reject" in made) return giveUpOn(shelf, id, made.reject)
  const still = old === null ? "is.null" : `eq.${encodeURIComponent(old)}`
  await restWrite(ctx, `${shelf.table}?id=eq.${id}&stripe_id=${still}`, { method: "PATCH", body: { stripe_id: made.id } })
}

export async function match(ctx: FunctionContext, shelf: Shelf, row: Row): Promise<void> {
  const id = String(row["id"])
  const stripeId = text(row["stripe_id"])
  const found = stripeId === null ? null : await current(ctx, stripePath(shelf.resource, stripeId))
  if (stripeId === null || found === null) return makeAgain(ctx, shelf, row, id)
  if (Object.keys(shelf.correction(row, found)).length === 0) return
  // Read again first: someone may have saved it since this page of rows was read.
  const [now] = await restRead(ctx, `${shelf.table}?id=eq.${id}&select=*`)
  const form = now?.["stripe_id"] === stripeId ? shelf.correction(now, found) : {}
  if (Object.keys(form).length === 0) return
  const answer = await stripePost(ctx, stripePath(shelf.resource, stripeId), form)
  if (!answer.ok) giveUpOn(shelf, id, answer.reason, answer.status)
}
