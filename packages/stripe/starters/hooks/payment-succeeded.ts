// Runs for each successful payment: a one-off purchase, and every subscription payment.
// This file is yours. It is written once and never overwritten.
import { hooks, type AfterChange } from "../_supatype/hooks.ts"

const paid: AfterChange<"stripe_payments"> = async (ctx) => {
  if (ctx.operation !== "insert") return
  for (const payment of ctx.rows) {
    // A payment copied in from before you connected Stripe is not news.
    if (payment.imported) continue
    // Your code goes here, for example a thank-you email or adding credits.
    // Delivery is at least once, so this can run again for the same payment. Pass payment.id as the
    // idempotency key to any outside service you call.
  }
}

export default hooks({ afterChange: paid })
