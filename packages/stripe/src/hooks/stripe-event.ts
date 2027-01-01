// Saves what Stripe's webhooks are about.
import type { FunctionContext } from "../shared/context.js"
import { SendAgain } from "../shared/fetched.js"
import { jsonOf, reply } from "../shared/net.js"
import { saveEvent } from "../shared/save.js"
import { record } from "../shared/values.js"

export default async function stripeEvent(req: Request, ctx: FunctionContext): Promise<Response> {
  const event = record(record(await jsonOf(req))["object"])
  try {
    await saveEvent(ctx, event)
  } catch (error) {
    if (!(error instanceof SendAgain)) throw error
    console.error(error.message)
    return reply(503, error.message)
  }
  return Response.json({})
}
