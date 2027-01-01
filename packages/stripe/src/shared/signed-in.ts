// What the checkout and billing functions check before either does its own work.
import { callerOf, type Caller } from "./caller.js"
import type { FunctionContext, Row } from "./context.js"
import { jsonOf, reply } from "./net.js"
import { siteAddress } from "./site.js"
import { stripeKey } from "./key.js"
import { record } from "./values.js"

export interface Visit {
  user: Caller
  site: string
  body: Row
}

type Handle = (ctx: FunctionContext, visit: Visit) => Promise<Response>

async function admit(req: Request, ctx: FunctionContext, handle: Handle): Promise<Response> {
  const user = await callerOf(req, ctx)
  if (user === null) return reply(401, "Sign in first")
  const held = await stripeKey(ctx)
  if (!("key" in held)) return reply(503, held.reason)
  const site = siteAddress(ctx.env, held.site)
  if (site === null) return reply(500, "The address of the site is not set. Add it to the Stripe connection in Studio, or set SITE_ADDRESS")
  return handle(ctx, { user, site, body: record(await jsonOf(req)) })
}

/** `failure` is all a buyer is told when something breaks: the detail goes to the project's logs. */
export function signedInFunction(failure: string, handle: Handle) {
  return async (req: Request, ctx: FunctionContext): Promise<Response> => {
    try {
      return await admit(req, ctx, handle)
    } catch (error) {
      console.error(error instanceof Error ? error.message : failure)
      return reply(502, failure)
    }
  }
}
