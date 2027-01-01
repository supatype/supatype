import type { Env } from "./context.js"
import { jsonOf, send } from "./net.js"
import { record, text } from "./values.js"

export const STRIPE_VERSION = "2025-09-30.clover"
export const NOT_CONNECTED = "Stripe is not connected yet"
const BUSY_TRIES = 5
const BUSY_WAIT_MS = 400

/** `status` is 0 when Stripe never answered. `reason` is a sentence that is safe to show and to log. */
export type StripeAnswer =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; status: number; reason: string }

/** The one place the key is read, so moving it to an encrypted store changes this and nothing else. */
export function stripeKey(env: Env): string | null {
  return text(env["STRIPE_SECRET_KEY"])
}

/** The override exists for tests. Anything but a local name is ignored, so the key cannot be sent away. */
function apiBase(env: Env): string {
  const override = env["STRIPE_API_BASE"]
  if (override === undefined || !URL.canParse(override)) return "https://api.stripe.com"
  const { protocol, hostname, origin } = new URL(override)
  const local = hostname === "127.0.0.1" || /^[a-z0-9_-]+$/i.test(hostname)
  return protocol === "http:" && local ? origin : "https://api.stripe.com"
}

function redact(message: string, key: string): string {
  return message.replaceAll(key, "***").replace(/\b[srp]k_(live|test)_[\w*]+/g, "***")
}

interface Call {
  path: string
  form?: Record<string, string>
  idempotencyKey?: string
}

function requestOf(key: string, call: Call): RequestInit {
  return {
    method: call.form === undefined ? "GET" : "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "stripe-version": STRIPE_VERSION,
      ...(call.idempotencyKey !== undefined && { "idempotency-key": call.idempotencyKey }),
    },
    ...(call.form !== undefined && { body: new URLSearchParams(call.form) }),
  }
}

async function answerOf(res: Response, key: string): Promise<StripeAnswer> {
  const body = record(await jsonOf(res))
  if (res.ok) return { ok: true, body }
  const said = text(record(body["error"])["message"]) ?? `it answered ${res.status}`
  return { ok: false, status: res.status, reason: `Stripe said: ${redact(said, key)}` }
}

async function ask(env: Env, call: Call, tries = BUSY_TRIES): Promise<StripeAnswer> {
  const key = stripeKey(env)
  if (key === null) return { ok: false, status: 0, reason: NOT_CONNECTED }
  let res: Response
  try {
    res = await send(`${apiBase(env)}/v1/${call.path}`, requestOf(key, call))
  } catch {
    return { ok: false, status: 0, reason: "Stripe could not be reached" }
  }
  // Two clicks at once share an idempotency key. Stripe answers the second 409 until the first is done.
  if (res.status === 409 && call.idempotencyKey !== undefined && tries > 1) {
    await new Promise((done) => setTimeout(done, BUSY_WAIT_MS))
    return ask(env, call, tries - 1)
  }
  return answerOf(res, key)
}

export type Resource = "products" | "prices" | "promotion_codes"

export function stripePath(resource: Resource, id: string): string {
  return `${resource}/${encodeURIComponent(id)}`
}

export function stripeGet(env: Env, path: string): Promise<StripeAnswer> {
  return ask(env, { path })
}

export function stripePost(
  env: Env,
  path: string,
  form: Record<string, string>,
  idempotencyKey?: string,
): Promise<StripeAnswer> {
  return ask(env, { path, form, ...(idempotencyKey !== undefined && { idempotencyKey }) })
}

/** Stripe refuses a key reused with other values, so the values are part of the key. */
export async function idempotencyKey(prefix: string, form: Record<string, string>): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(form))
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
  return `${prefix}-${Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")}`
}
