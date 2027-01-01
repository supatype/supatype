// Saves Stripe's records into our tables. An event only says which record to look at: what is saved is the
// record as Stripe has it now, so an old, repeated or reordered event does no harm.
import type { FunctionContext, Row } from "./context.js"
import type { SavedEventType } from "./events.js"
import { current, SendAgain } from "./fetched.js"
import {
  disputedCharge,
  invoicePayment,
  invoicePrice,
  moneyTakenBack,
  oneOffPayment,
  priceRowOf,
  sessionRow,
  subscriptionRow,
} from "./records.js"
import { restRead, restWrite } from "./rest.js"
import { stripePath } from "./stripe.js"
import { list, record, text } from "./values.js"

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

const SESSION_PARTS = ["payment_intent.latest_charge", "line_items"] as const

/** The query that asks for a session's parts, which Stripe otherwise leaves out. In a list each is under `data.`. */
export const sessionParts = (under = ""): string => SESSION_PARTS.map((part) => `expand[]=${under}${part}`).join("&")

/** A copied record and when it was asked for. `connected` is set when copying what was there before connecting. */
export interface Copy {
  syncedAt: string
  connected?: string
}

/** A payment from before the project was connected is marked, so the payment hook can tell it is not news. */
function datedPayment(payment: Row | null, connected: string | undefined): Row | null {
  if (payment === null || connected === undefined) return payment
  return { ...payment, imported: Date.parse(String(payment["paid_at"])) < Date.parse(connected) }
}

export async function saveSession(ctx: FunctionContext, session: Row, copy: Copy, paying = true): Promise<void> {
  const disputed = await isDisputed(ctx, session)
  await saveLatest(ctx, "stripe_checkout_sessions", sessionRow(session, disputed), copy.syncedAt)
  if (paying && !disputed) await recordPayment(ctx, datedPayment(oneOffPayment(session), copy.connected))
}

export async function saveSubscription(ctx: FunctionContext, subscription: Row, copy: Copy): Promise<void> {
  await saveLatest(ctx, "stripe_subscriptions", subscriptionRow(subscription), copy.syncedAt)
}

export async function saveInvoice(ctx: FunctionContext, invoice: Row, connected?: string): Promise<void> {
  const payment = invoicePayment(invoice)
  if (payment === null) return
  const priceId = invoicePrice(invoice)
  // An invoice carries only the price's id, and our row's id is on the price itself.
  const price = priceId === null ? null : await current(ctx, stripePath("prices", priceId))
  await recordPayment(ctx, datedPayment({ ...payment, price: priceRowOf(price) }, connected))
}

async function syncSession(ctx: FunctionContext, id: string, paying: boolean): Promise<void> {
  const syncedAt = new Date().toISOString()
  const session = await current(ctx, `checkout/sessions/${id}?${sessionParts()}`)
  if (session !== null) await saveSession(ctx, session, { syncedAt }, paying)
}

async function syncSubscription(ctx: FunctionContext, id: string): Promise<void> {
  const syncedAt = new Date().toISOString()
  const subscription = await current(ctx, `subscriptions/${id}`)
  if (subscription !== null) await saveSubscription(ctx, subscription, { syncedAt })
}

async function syncInvoice(ctx: FunctionContext, id: string): Promise<void> {
  const invoice = await current(ctx, `invoices/${id}`)
  if (invoice !== null) await saveInvoice(ctx, invoice)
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

const SAVERS: Readonly<Record<SavedEventType, Saver>> = {
  "checkout.session.completed": checkout,
  "checkout.session.async_payment_succeeded": checkout,
  "customer.subscription.created": subscription,
  "customer.subscription.updated": subscription,
  "customer.subscription.deleted": subscription,
  "invoice.paid": { id: /^in_\w+$/, save: syncInvoice },
  "charge.refunded": { id: /^(ch|py)_\w+$/, save: syncOrderBehind("charges") },
  "charge.dispute.created": dispute,
  "charge.dispute.funds_withdrawn": dispute,
  "charge.dispute.funds_reinstated": dispute,
  "charge.dispute.closed": dispute,
}

/** The id of the record an event is about, when it is one that is saved here. */
function subjectOf(event: Row): { saver: Saver; id: string } | null {
  const saver = Object.entries(SAVERS).find(([type]) => type === event["type"])?.[1]
  const id = text(record(record(event["data"])["object"])["id"])
  return saver === undefined || id === null || !saver.id.test(id) ? null : { saver, id }
}

export async function saveEvent(ctx: FunctionContext, event: Row): Promise<void> {
  const subject = subjectOf(event)
  if (subject !== null) await subject.saver.save(ctx, subject.id)
}
