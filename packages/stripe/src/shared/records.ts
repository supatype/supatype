// Stripe's records as rows of our tables.
import type { Row } from "./context.js"
import { fromMinorUnits } from "./money.js"
import { list, record, text, uuid } from "./values.js"

const userOf = (metadata: unknown): string | null => uuid(record(metadata)["user_id"])

const timeOf = (seconds: unknown): string | null =>
  typeof seconds === "number" ? new Date(seconds * 1000).toISOString() : null

const firstOf = (page: unknown): Record<string, unknown> => record(list(record(page)["data"])[0])

const chargeOf = (session: Row): Record<string, unknown> => record(record(session["payment_intent"])["latest_charge"])

/** The id of our own row for a Stripe price, which outlives a change of amount. Null for a price made elsewhere. */
export const priceRowOf = (price: unknown): string | null => uuid(record(record(price)["metadata"])["supatype_id"])

const priceOfSession = (session: Row): string | null => priceRowOf(firstOf(session["line_items"])["price"])

/** The charge behind an order, when its buyer has ever disputed it. Stripe keeps the mark after a win. */
export function disputedCharge(session: Row): string | null {
  const charge = chargeOf(session)
  return charge["disputed"] === true ? text(charge["id"]) : null
}

/**
 * Whether the buyer's bank holds the money now. A bank that is only asking has moved none, and one that
 * decided for the seller has given it back, so this is read from the money and not from the status.
 */
export function moneyTakenBack(dispute: unknown): boolean {
  const moves = list(record(dispute)["balance_transactions"]).map((move) => Number(record(move)["amount"]))
  return moves.filter((amount) => amount < 0).length > moves.filter((amount) => amount > 0).length
}

export function sessionRow(session: Row, disputed: boolean): Row {
  return {
    stripe_id: session["id"],
    mode: text(session["mode"]) ?? "",
    payment_status: text(session["payment_status"]) ?? "",
    // Stripe sets this only once the whole charge is refunded.
    refunded: chargeOf(session)["refunded"] === true,
    disputed,
    price: priceOfSession(session),
    user_id: userOf(session["metadata"]),
  }
}

export function subscriptionRow(subscription: Row): Row {
  const item = firstOf(subscription["items"])
  return {
    stripe_id: subscription["id"],
    status: text(subscription["status"]) ?? "",
    price: priceRowOf(item["price"]),
    current_period_end: timeOf(item["current_period_end"] ?? subscription["current_period_end"]),
    // A planned cancellation can arrive as a date alone.
    cancel_at_period_end: subscription["cancel_at_period_end"] === true || typeof subscription["cancel_at"] === "number",
    user_id: userOf(subscription["metadata"]),
    test: subscription["livemode"] === false,
  }
}

interface Payment {
  id: unknown
  userId: string | null
  minor: number
  currency: string
  kind: "one_off" | "subscription"
  price: string | null
  paidAt: unknown
}

function paymentRow(payment: Payment): Row {
  return {
    stripe_id: payment.id,
    user_id: payment.userId,
    amount: fromMinorUnits(payment.minor, payment.currency),
    currency: payment.currency,
    kind: payment.kind,
    price: payment.price,
    paid_at: timeOf(payment.paidAt) ?? new Date().toISOString(),
    imported: false,
  }
}

/** A subscription's checkout is not a payment here: its invoice is, and one row each is enough. */
export function oneOffPayment(session: Row): Row | null {
  const paid = session["payment_status"] === "paid" || session["payment_status"] === "no_payment_required"
  const minor = session["amount_total"]
  if (session["mode"] !== "payment" || !paid || typeof minor !== "number") return null
  if (chargeOf(session)["refunded"] === true) return null
  return paymentRow({
    id: session["id"],
    userId: userOf(session["metadata"]),
    minor,
    currency: text(session["currency"]) ?? "",
    kind: "one_off",
    price: priceOfSession(session),
    paidAt: chargeOf(session)["created"] ?? session["created"],
  })
}

/** Stripe's id of the price an invoice is for. After a change of plan the new price is on the last line. */
export function invoicePrice(invoice: Row): string | null {
  const line = record(list(record(invoice["lines"])["data"]).at(-1))
  return text(record(record(line["pricing"])["price_details"])["price"])
}

/** Nothing for a trial or a free month, and nothing for an invoice that is not a subscription's. */
export function invoicePayment(invoice: Row): Row | null {
  const details = record(record(invoice["parent"])["subscription_details"])
  const minor = invoice["amount_paid"]
  if (text(details["subscription"]) === null || typeof minor !== "number" || minor <= 0) return null
  return paymentRow({
    id: invoice["id"],
    userId: userOf(details["metadata"]),
    minor,
    currency: text(invoice["currency"]) ?? "",
    kind: "subscription",
    price: null,
    paidAt: record(invoice["status_transitions"])["paid_at"] ?? invoice["created"],
  })
}
