// Runs when a person pastes a Stripe key into Studio, and when they take it away again. Nothing is kept
// until this says the key is good.
import type { FunctionContext, Row } from "../shared/context.js"
import { isLive, withKey } from "../shared/key.js"
import { jsonOf, reply } from "../shared/net.js"
import { PERMISSIONS, type Permission } from "../shared/permissions.js"
import { STRIPE_VERSION, stripeDelete, stripeGet, stripePath, stripePost, type StripeAnswer } from "../shared/stripe.js"
import { list, record, text } from "../shared/values.js"

const LIMITED_KEY = /^rk_(test|live)_\w+$/

interface Endpoint {
  secret: string | null
  state: Row
}

function wrongKind(key: string): string | null {
  if (LIMITED_KEY.test(key)) return null
  if (key.startsWith("sk_")) return "That key can do anything in your Stripe account. Make a restricted key, which starts with rk_"
  if (key.startsWith("pk_")) return "That is the publishable key. Make a restricted key, which starts with rk_"
  return "A restricted key starts with rk_test_ or rk_live_"
}

/** Asks for something harmless. A write is tried with a field Stripe does not know, so nothing is made. */
function tryOut(ctx: FunctionContext, { level, path }: Permission): Promise<StripeAnswer> {
  return level === "Read" ? stripeGet(ctx, `${path}?limit=1`) : stripePost(ctx, path, { supatype_check: "1" })
}

/** Null when the key may do all that is needed. */
async function refusalOf(ctx: FunctionContext): Promise<Response | null> {
  const answers = await Promise.all(PERMISSIONS.map((permission) => tryOut(ctx, permission)))
  const statuses = answers.map((answer) => (answer.ok ? 200 : answer.status))
  if (statuses.includes(401)) return reply(422, "Stripe does not recognise this key")
  if (statuses.some((status) => status === 0 || status === 429 || status >= 500)) {
    return reply(503, "Stripe could not be asked about this key")
  }
  const missing = PERMISSIONS.filter((_, i) => statuses[i] === 403).map(({ name, level }) => `${name} (${level})`)
  return missing.length === 0 ? null : reply(422, `This key is missing permissions: ${missing.join(", ")}`)
}

async function makeEndpoint(ctx: FunctionContext, url: string, events: string[]): Promise<Endpoint | Response> {
  const answer = await stripePost(ctx, "webhook_endpoints", {
    url,
    api_version: STRIPE_VERSION,
    description: "Supatype",
    ...Object.fromEntries(events.map((type, i) => [`enabled_events[${i}]`, type])),
  })
  if (!answer.ok) return reply(answer.status === 0 || answer.status >= 500 ? 503 : 422, answer.reason)
  return { secret: text(answer.body["secret"]), state: { endpoint: answer.body["id"] } }
}

/** A laptop cannot be reached by Stripe. The secret is then the one that `stripe listen` prints. */
function pastedSecret(secret: string | null): Endpoint | Response {
  if (secret !== null && !/^whsec_\w+$/.test(secret)) return reply(422, "A webhook signing secret starts with whsec_")
  return { secret, state: {} }
}

function detailsOf(key: string, secret: string | null): Row {
  const live = isLive(key)
  const notices = [
    ...(live ? [] : ["This is a test key, so no real money moves."]),
    ...(secret === null ? ["Stripe cannot reach this project, so payments are only copied in once a day."] : []),
  ]
  return { badge: live ? "live" : "test", facts: [{ label: "Key", value: `ends in ${key.slice(-4)}` }], notices }
}

async function connect(ctx: FunctionContext, key: string, asked: Row): Promise<Response> {
  const wrong = wrongKind(key)
  if (wrong !== null) return reply(422, wrong)
  const given = withKey(ctx, key)
  const refusal = await refusalOf(given)
  if (refusal !== null) return refusal
  const url = text(asked["eventsUrl"])
  const events = list(asked["events"]).map(String)
  const endpoint = url === null ? pastedSecret(text(asked["eventSecret"])) : await makeEndpoint(given, url, events)
  if (endpoint instanceof Response) return endpoint
  const { secret, state } = endpoint
  return Response.json({ patch: { ...(secret !== null && { eventSecret: secret }), details: detailsOf(key, secret), state } })
}

async function disconnect(ctx: FunctionContext, key: string, state: Row): Promise<Response> {
  const endpoint = text(state["endpoint"])
  if (endpoint === null) return Response.json({ patch: {} })
  const answer = await stripeDelete(withKey(ctx, key), stripePath("webhook_endpoints", endpoint))
  return answer.ok || answer.status === 404 ? Response.json({ patch: {} }) : reply(422, answer.reason)
}

export default async function stripeSetup(req: Request, ctx: FunctionContext): Promise<Response> {
  const asked = record(await jsonOf(req))
  const key = text(asked["key"]) ?? ""
  if (asked["action"] === "connect") return connect(ctx, key, asked)
  if (asked["action"] === "disconnect") return disconnect(ctx, key, record(asked["state"]))
  return reply(400, "Say whether to connect or disconnect")
}
