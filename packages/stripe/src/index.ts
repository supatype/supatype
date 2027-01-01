import { defineIntegration, env } from "@supatype/cli"
import type { ConnectionDecl, IntegrationDefinition } from "@supatype/types"
import { SAVED_EVENTS, type SavedEventType } from "./shared/events.js"
import { PERMISSIONS } from "./shared/permissions.js"

export { SAVED_EVENTS, type SavedEventType }

/** Message type to the handler in `hooks/` that takes it. The saved types are not yours to take. */
export type StripeHandlers = Readonly<Record<string, string>> & { readonly [Type in SavedEventType]?: never }

export interface StripeOptions {
  handlers?: StripeHandlers
}

const CONNECTION: ConnectionDecl = {
  obtain: "pasted",
  setup: "stripe-setup",
  catchUp: { handler: "stripe-catch-up", every: "24h" },
  baseUrl: "https://api.stripe.com",
  siteAddress: true,
  display: {
    title: "Stripe",
    summary: "Take one-off and subscription payments on Stripe's own page.",
    keyName: "restricted key",
    keyUrl: "https://dashboard.stripe.com/apikeys",
    steps: [
      "Open your API keys in Stripe. Use a sandbox while you try things out.",
      "Create a restricted key with the permissions below and no others.",
      "Copy the key, which starts with rk_, and paste it here.",
    ],
    permissions: PERMISSIONS.map(({ name, level }) => ({ name, level })),
    listen: "stripe listen --forward-to {eventsUrl}",
  },
}

export function stripe(options: StripeOptions = {}): IntegrationDefinition {
  const handlers: Readonly<Record<string, string>> = options.handlers ?? {}
  const taken = SAVED_EVENTS.find((type) => Object.hasOwn(handlers, type))
  if (taken !== undefined) {
    throw new Error(`${taken} is already saved for you. Put a hook on the table it is saved to instead.`)
  }
  return defineIntegration({
    name: "stripe",
    connection: CONNECTION,
    events: {
      signature: { style: "timestamp-hmac-hex", header: "Stripe-Signature", secret: env("STRIPE_WEBHOOK_SECRET") },
      id: { body: "id" },
      topic: { body: "type" },
      handlers: { ...Object.fromEntries(SAVED_EVENTS.map((type) => [type, "stripe-event"])), ...handlers },
    },
  })
}
