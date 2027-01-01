// Adds `supatype.stripe` to clients made after this module is imported. It holds no Stripe key: it calls
// the two functions the package adds to the project.
import { registerClientExtension, SupatypeError, type SupatypeClient } from "@supatype/client"

export type StripeResult<T> = { data: T; error: null } | { data: null; error: SupatypeError }

export interface CheckoutOptions {
  /** The id of a row in `stripe_prices`. */
  price: string
  /** 1 to 99. */
  quantity?: number
  /** Pages of your own site, such as `/thanks`. */
  successPath?: string
  cancelPath?: string
}

export interface StripeClient {
  /** A Stripe payment page for a price. The user must be signed in. */
  checkout(options: CheckoutOptions): Promise<StripeResult<{ id: string; url: string }>>
  /** Stripe's page for managing and cancelling what the signed-in user pays for. */
  portal(options?: { returnPath?: string }): Promise<StripeResult<{ url: string }>>
}

declare module "@supatype/client" {
  interface SupatypeExtensions {
    stripe: StripeClient
  }
}

type Functions = Pick<SupatypeClient, "functions">

/** The function's answer as an object of strings, checked rather than assumed. */
async function call(client: Functions, name: string, body: object): Promise<StripeResult<(field: string) => unknown>> {
  const { data, error } = await client.functions.invoke(name, { body })
  if (error !== null) return { data: null, error }
  const answer = new Map<string, unknown>(typeof data === "object" && data !== null ? Object.entries(data) : [])
  return { data: (field) => answer.get(field), error: null }
}

const unexpected = (name: string): { data: null; error: SupatypeError } => ({
  data: null,
  error: new SupatypeError({ message: `${name} answered in a shape that was not expected` }),
})

async function checkout(client: Functions, options: CheckoutOptions): ReturnType<StripeClient["checkout"]> {
  const { data, error } = await call(client, "stripe-checkout", options)
  if (error !== null) return { data: null, error }
  const id = data("id")
  const url = data("url")
  if (typeof id !== "string" || typeof url !== "string") return unexpected("stripe-checkout")
  return { data: { id, url }, error: null }
}

async function portal(client: Functions, options: { returnPath?: string }): ReturnType<StripeClient["portal"]> {
  const { data, error } = await call(client, "stripe-portal", options)
  if (error !== null) return { data: null, error }
  const url = data("url")
  return typeof url === "string" ? { data: { url }, error: null } : unexpected("stripe-portal")
}

registerClientExtension("stripe", (client) => ({
  checkout: (options) => checkout(client, options),
  portal: (options = {}) => portal(client, options),
}))
