import { defineIntegration, env } from "@supatype/cli"
import type { IntegrationDefinition } from "@supatype/types"

/** The Stripe messages this package saves into its own tables. */
export const SAVED_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.paid",
  "charge.refunded",
  "charge.dispute.created",
  "charge.dispute.funds_withdrawn",
  "charge.dispute.funds_reinstated",
  "charge.dispute.closed",
] as const

export type SavedEventType = (typeof SAVED_EVENTS)[number]

/** Message type to the handler in `hooks/` that takes it. The saved types are not yours to take. */
export type StripeHandlers = Readonly<Record<string, string>> & { readonly [Type in SavedEventType]?: never }

export interface StripeOptions {
  handlers?: StripeHandlers
}

export function stripe(options: StripeOptions = {}): IntegrationDefinition {
  const handlers: Readonly<Record<string, string>> = options.handlers ?? {}
  const taken = SAVED_EVENTS.find((type) => Object.hasOwn(handlers, type))
  if (taken !== undefined) {
    throw new Error(`${taken} is already saved for you. Put a hook on the table it is saved to instead.`)
  }
  return defineIntegration({
    name: "stripe",
    events: {
      signature: { style: "timestamp-hmac-hex", header: "Stripe-Signature", secret: env("STRIPE_WEBHOOK_SECRET") },
      id: { body: "id" },
      topic: { body: "type" },
      handlers: { ...Object.fromEntries(SAVED_EVENTS.map((type) => [type, "stripe-event"])), ...handlers },
    },
  })
}
