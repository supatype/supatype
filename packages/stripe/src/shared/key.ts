// Where the Stripe key comes from: the project's connection, which a person made in Studio and the
// server keeps encrypted, or else the STRIPE_SECRET_KEY setting of a project that never connected one.
import type { FunctionContext } from "./context.js"
import { jsonOf, send } from "./net.js"
import { serviceHeaders } from "./rest.js"
import { record, text } from "./values.js"

/**
 * A key, or why there is none, in words that are safe to show. `site` is the address a person gave for
 * the project's site when they connected the key.
 */
export type KeyAnswer = { key: string; site?: string } | { reason: string }

export const NOT_CONNECTED = "Stripe is not connected yet"
const UNREADABLE: KeyAnswer = { reason: "The Stripe key could not be read" }

/** Asked for once in each call of a handler, and never kept longer, so a replaced key is used at once. */
const answers = new WeakMap<FunctionContext, Promise<KeyAnswer>>()

/** The same context with `key` as its key, for a key that is not stored yet. */
export function withKey(ctx: FunctionContext, key: string): FunctionContext {
  const given = { ...ctx }
  answers.set(given, Promise.resolve({ key }))
  return given
}

function fromSettings(ctx: FunctionContext): KeyAnswer {
  const key = text(ctx.env["STRIPE_SECRET_KEY"])
  return key === null ? { reason: NOT_CONNECTED } : { key }
}

/** 404 is a project with no connection, and 410 one whose key was disconnected. */
const isNotConnected = (status: number): boolean => status === 404 || status === 410

async function ask(ctx: FunctionContext): Promise<KeyAnswer> {
  // A handler without the service role cannot ask the server.
  if (ctx.serviceRoleKey === undefined) return fromSettings(ctx)
  let res: Response
  try {
    res = await send(`${ctx.url}/integrations/v1/connections/stripe/key`, {
      method: "POST",
      headers: serviceHeaders(ctx),
      body: "{}",
    })
  } catch {
    return UNREADABLE
  }
  if (isNotConnected(res.status)) return fromSettings(ctx)
  // Never the setting here: it may be a key to another account than the one that is connected.
  const held = res.ok ? record(await jsonOf(res)) : {}
  const key = text(held["key"]), site = text(held["siteAddress"])
  if (key === null) return UNREADABLE
  return site === null ? { key } : { key, site }
}

export function stripeKey(ctx: FunctionContext): Promise<KeyAnswer> {
  const known = answers.get(ctx)
  if (known !== undefined) return known
  const asked = ask(ctx)
  answers.set(ctx, asked)
  return asked
}

/** Live keys say so in their name, as do full ones in the setting. */
export const isLive = (key: string): boolean => /^[sr]k_live_/.test(key)
