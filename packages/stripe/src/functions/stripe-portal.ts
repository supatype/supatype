import type { Caller } from "../shared/caller.js"
import type { FunctionContext } from "../shared/context.js"
import { jsonOf, reply, send } from "../shared/net.js"
import { signedInFunction, type Visit } from "../shared/signed-in.js"
import { returnUrl } from "../shared/site.js"
import { isMissing, stripePost } from "../shared/stripe.js"
import { list, record, text } from "../shared/values.js"

const NOTHING = "There is nothing to manage yet"

/** Read with the caller's own token, so the owner rule decides whose customer this can be. */
async function ownCustomer(ctx: FunctionContext, user: Caller): Promise<string | null> {
  const path = `stripe_customers?user_id=eq.${user.id}&select=stripe_id`
  const res = await send(`${ctx.url}/rest/v1/${path}`, { headers: user.headers })
  if (!res.ok) throw new Error(`The database API answered ${res.status}`)
  return text(record(list(await jsonOf(res))[0])["stripe_id"])
}

async function portal(ctx: FunctionContext, { user, site, body }: Visit): Promise<Response> {
  const back = returnUrl(site, body["returnPath"])
  if (back === null) return reply(400, "A return path starts with one / and stays on this site")
  const customer = await ownCustomer(ctx, user)
  if (customer === null) return reply(404, NOTHING)
  const answer = await stripePost(ctx, "billing_portal/sessions", { customer, return_url: back })
  if (isMissing(answer, "customer")) return reply(404, NOTHING)
  const url = answer.ok ? text(answer.body["url"]) : null
  if (url === null) throw new Error(answer.ok ? "Stripe answered without a page" : answer.reason)
  return Response.json({ url })
}

export default signedInFunction("The billing page could not be opened", portal)
