// The one Stripe customer kept for each user.
import type { FunctionContext, Row } from "./context.js"
import { restRead, restWrite } from "./rest.js"
import { text } from "./values.js"

export async function customerOfUser(ctx: FunctionContext, userId: string): Promise<string | null> {
  const [known] = await restRead(ctx, `stripe_customers?user_id=eq.${userId}&select=stripe_id`)
  return text(known?.["stripe_id"])
}

/** `old` is the customer this one takes the place of, as after connecting another Stripe account. */
export async function keepCustomer(ctx: FunctionContext, userId: string, id: string, old: string | null): Promise<void> {
  const body: Row = { stripe_id: id, user_id: userId }
  if (old === null) {
    const path = "stripe_customers?on_conflict=user_id"
    await restWrite(ctx, path, { method: "POST", body, duplicates: "ignore-duplicates" })
    return
  }
  const held = `stripe_customers?user_id=eq.${userId}&stripe_id=eq.${encodeURIComponent(old)}`
  await restWrite(ctx, held, { method: "PATCH", body: { stripe_id: id } })
}
