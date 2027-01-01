import type { Caller } from "../shared/caller.js"
import type { FunctionContext, Row } from "../shared/context.js"
import { customerOfUser, keepCustomer } from "../shared/customer.js"
import { reply } from "../shared/net.js"
import { restRead } from "../shared/rest.js"
import { signedInFunction, type Visit } from "../shared/signed-in.js"
import { returnUrl } from "../shared/site.js"
import { isMissing, stripePost, type StripeAnswer } from "../shared/stripe.js"
import { text, uuid } from "../shared/values.js"

interface Order {
  price: string
  quantity: number
  successUrl: string
  cancelUrl: string
}

interface Price {
  id: string
  recurring: boolean
}

/** Only these four are read. An amount in the request is never looked at. */
function orderOf(body: Row, site: string): Order | string {
  const price = uuid(body["price"])
  if (price === null) return "Send the id of a price"
  const quantity = body["quantity"] ?? 1
  if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
    return "A quantity is a whole number from 1 to 99"
  }
  const successUrl = returnUrl(site, body["successPath"])
  const cancelUrl = returnUrl(site, body["cancelPath"])
  if (successUrl === null || cancelUrl === null) return "A return path starts with one / and stays on this site"
  return { price, quantity, successUrl, cancelUrl }
}

/** The price to charge, only when it and its product are on sale and both are in Stripe. */
async function onSale(ctx: FunctionContext, priceId: string): Promise<Price | null> {
  const live = "active=is.true&stripe_id=not.is.null"
  const [price] = await restRead(ctx, `stripe_prices?id=eq.${priceId}&${live}&select=stripe_id,every,product_id`)
  const id = text(price?.["stripe_id"])
  if (price === undefined || id === null) return null
  const productId = encodeURIComponent(String(price["product_id"]))
  const products = await restRead(ctx, `stripe_products?id=eq.${productId}&${live}&select=id`)
  return products.length === 0 ? null : { id, recurring: price["every"] !== "once" }
}

function partOf(answer: StripeAnswer, field: string): string {
  if (!answer.ok) throw new Error(answer.reason)
  const value = text(answer.body[field])
  if (value === null) throw new Error(`Stripe answered without a ${field}`)
  return value
}

/** The idempotency key covers two clicks at once, which would otherwise make two customers. */
async function newCustomer(ctx: FunctionContext, user: Caller, old: string | null): Promise<string> {
  const form = { ...(user.email !== null && { email: user.email }), "metadata[user_id]": user.id }
  const id = partOf(await stripePost(ctx, "customers", form, `customer-${user.id}-${old ?? "new"}`), "id")
  await keepCustomer(ctx, user.id, id, old)
  return id
}

function sessionForm(user: Caller, order: Order, price: Price): Record<string, string> {
  // Copied on to the subscription or payment, so later messages still say who paid.
  const carrier = price.recurring ? "subscription_data" : "payment_intent_data"
  return {
    mode: price.recurring ? "subscription" : "payment",
    "line_items[0][price]": price.id,
    "line_items[0][quantity]": String(order.quantity),
    "metadata[user_id]": user.id,
    [`${carrier}[metadata][user_id]`]: user.id,
    allow_promotion_codes: "true",
    success_url: order.successUrl,
    cancel_url: order.cancelUrl,
  }
}

async function openSession(ctx: FunctionContext, user: Caller, order: Order, price: Price): Promise<Response> {
  const form = sessionForm(user, order, price)
  const open = (customer: string) => stripePost(ctx, "checkout/sessions", { ...form, customer })
  const known = await customerOfUser(ctx, user.id)
  let answer = await open(known ?? (await newCustomer(ctx, user, null)))
  // The account that is connected now may be another one, or someone deleted the customer in Stripe.
  if (known !== null && isMissing(answer, "customer")) answer = await open(await newCustomer(ctx, user, known))
  return Response.json({ id: partOf(answer, "id"), url: partOf(answer, "url") })
}

async function checkout(ctx: FunctionContext, { user, site, body }: Visit): Promise<Response> {
  const order = orderOf(body, site)
  if (typeof order === "string") return reply(400, order)
  const price = await onSale(ctx, order.price)
  return price === null ? reply(400, "That is not on sale") : openSession(ctx, user, order, price)
}

export default signedInFunction("The payment page could not be opened", checkout)
