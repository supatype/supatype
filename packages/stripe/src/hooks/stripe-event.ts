// Saves what Stripe's webhooks are about. The message only says which record to look at: what is saved
// is the record as Stripe has it now, so an old, repeated or reordered message does no harm.
import type { FunctionContext, Row } from "../shared/context.js"
import { jsonOf, reply } from "../shared/net.js"
import {
  disputedCharge,
  invoicePayment,
  invoicePrice,
  moneyTakenBack,
  oneOffPayment,
  priceRowOf,
  sessionRow,
  subscriptionRow,
} from "../shared/records.js"
import { restRead, restWrite } from "../shared/rest.js"
import { stripeGet, stripePath } from "../shared/stripe.js"
import { list, record, text } from "../shared/values.js"

/** The message could not be dealt with now, so the server is asked to send it again. */
class SendAgain extends Error {}

/** Null when Stripe has no such record. Anything else it will not answer is retried later. */
async function current(ctx: FunctionContext, path: string): Promise<Row | null> {
  const answer = await stripeGet(ctx.env, path)
  if (answer.ok) return answer.body
  if (answer.status === 404) return null
  throw new SendAgain(answer.reason)
}

const isNewer = (held: Row, syncedAt: string): boolean => Date.parse(String(held["synced_at"])) >= Date.parse(syncedAt)

/** The database writes a time differently from Stripe's, so times are compared as instants. */
function differs(held: Row, fetched: Row): boolean {
  return Object.entries(fetched).some(([column, value]) => {
    const kept = held[column] ?? null
    const time = column === "current_period_end" && typeof value === "string" && typeof kept === "string"
    return time ? Date.parse(value) !== Date.parse(kept) : kept !== value
  })
}

/**
 * `synced_at` is taken before the record is fetched, so a slow older fetch cannot overwrite a newer one.
 * The second patch covers a row that an older fetch added between our first patch and our insert.
 */
async function saveLatest(ctx: FunctionContext, table: string, row: Row, syncedAt: string): Promise<void> {
  const body = { ...row, synced_at: syncedAt }
  const id = encodeURIComponent(String(row["stripe_id"]))
  const older = `${table}?stripe_id=eq.${id}&synced_at=lt.${encodeURIComponent(syncedAt)}`
  const patch = () => restWrite(ctx, older, { method: "PATCH", body })
  if ((await patch()).length > 0) return
  const path = `${table}?on_conflict=stripe_id`
  const added = await restWrite(ctx, path, { method: "POST", body, duplicates: "ignore-duplicates" })
  if (added.length > 0 || (await patch()).length > 0) return
  // The held row was fetched after this one by its stamp. A slow request can still have read older data,
  // so a difference is fetched again rather than guessed at.
  const [held] = await restRead(ctx, `${table}?stripe_id=eq.${id}&select=*`)
  if (held !== undefined && isNewer(held, syncedAt) && differs(held, row)) {
    throw new SendAgain("A newer copy of this record says something else")
  }
}

/** Added once and never updated, so the payment-succeeded hook runs once for each payment. */
async function recordPayment(ctx: FunctionContext, row: Row | null): Promise<void> {
  if (row === null) return
  const path = "stripe_payments?on_conflict=stripe_id"
  await restWrite(ctx, path, { method: "POST", body: row, duplicates: "ignore-duplicates" })
}

/** Asked only about an order that was ever disputed, as Stripe leaves the charge marked after a win. */
async function isDisputed(ctx: FunctionContext, session: Row): Promise<boolean> {
  const charge = disputedCharge(session)
  if (charge === null) return false
  const found = await current(ctx, `disputes?charge=${encodeURIComponent(charge)}&limit=100`)
  return list(found?.["data"]).some(moneyTakenBack)
}

async function syncSession(ctx: FunctionContext, id: string, paying: boolean): Promise<void> {
  const syncedAt = new Date().toISOString()
  const expand = "expand[]=payment_intent.latest_charge&expand[]=line_items"
  const session = await current(ctx, `checkout/sessions/${id}?${expand}`)
  if (session === null) return
  const disputed = await isDisputed(ctx, session)
  await saveLatest(ctx, "stripe_checkout_sessions", sessionRow(session, disputed), syncedAt)
  if (paying && !disputed) await recordPayment(ctx, oneOffPayment(session))
}

async function syncSubscription(ctx: FunctionContext, id: string): Promise<void> {
  const syncedAt = new Date().toISOString()
  const subscription = await current(ctx, `subscriptions/${id}`)
  if (subscription === null) return
  await saveLatest(ctx, "stripe_subscriptions", subscriptionRow(subscription), syncedAt)
}

async function recordInvoice(ctx: FunctionContext, id: string): Promise<void> {
  const invoice = await current(ctx, `invoices/${id}`)
  if (invoice === null) return
  const payment = invoicePayment(invoice)
  if (payment === null) return
  const priceId = invoicePrice(invoice)
  // An invoice carries only the price's id, and our row's id is on the price itself.
  const price = priceId === null ? null : await current(ctx, stripePath("prices", priceId))
  await recordPayment(ctx, { ...payment, price: priceRowOf(price) })
}

/** A refund names a charge and a chargeback a dispute. The row either changes is the checkout session behind it. */
const syncOrderBehind = (resource: "charges" | "disputes") => async (ctx: FunctionContext, id: string): Promise<void> => {
  const subject = await current(ctx, `${resource}/${id}`)
  const intent = text(subject?.["payment_intent"])
  if (intent === null) return
  const found = await current(ctx, `checkout/sessions?payment_intent=${encodeURIComponent(intent)}`)
  const session = text(record(list(found?.["data"])[0])["id"])
  if (session !== null) await syncSession(ctx, session, false)
}

interface Saver {
  /** The shape of the id, checked before it goes into a URL. */
  id: RegExp
  save: (ctx: FunctionContext, id: string) => Promise<void>
}

const checkout: Saver = { id: /^cs_\w+$/, save: (ctx, id) => syncSession(ctx, id, true) }
const subscription: Saver = { id: /^sub_\w+$/, save: syncSubscription }
const dispute: Saver = { id: /^(du|dp)_\w+$/, save: syncOrderBehind("disputes") }

const SAVERS: Readonly<Record<string, Saver>> = {
  "checkout.session.completed": checkout,
  "checkout.session.async_payment_succeeded": checkout,
  "customer.subscription.created": subscription,
  "customer.subscription.updated": subscription,
  "customer.subscription.deleted": subscription,
  "invoice.paid": { id: /^in_\w+$/, save: recordInvoice },
  "charge.refunded": { id: /^(ch|py)_\w+$/, save: syncOrderBehind("charges") },
  "charge.dispute.created": dispute,
  "charge.dispute.funds_withdrawn": dispute,
  "charge.dispute.funds_reinstated": dispute,
  "charge.dispute.closed": dispute,
}

export default async function stripeEvent(req: Request, ctx: FunctionContext): Promise<Response> {
  const event = record(record(await jsonOf(req))["object"])
  const saver = SAVERS[String(event["type"])]
  const id = text(record(record(event["data"])["object"])["id"])
  if (saver === undefined || id === null || !saver.id.test(id)) return Response.json({})
  try {
    await saver.save(ctx, id)
  } catch (error) {
    if (!(error instanceof SendAgain)) throw error
    console.error(error.message)
    return reply(503, error.message)
  }
  return Response.json({})
}
