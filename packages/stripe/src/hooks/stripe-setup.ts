// Runs when a person pastes a Stripe key into Studio, and when they take it away again. Nothing is kept
// until this says the key is good.
import type { FunctionContext, Row } from "../shared/context.js"
import { bodyOf, refusalFor } from "../shared/fetched.js"
import { isLive, withKey } from "../shared/key.js"
import { jsonOf, reply } from "../shared/net.js"
import { PERMISSIONS, type Permission } from "../shared/permissions.js"
import {
  enabledEvents, isTemporary, STRIPE_VERSION, stripeDelete, stripeGet, stripePath, stripePost, type StripeAnswer,
} from "../shared/stripe.js"
import { isRecord, list, record, text } from "../shared/values.js"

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
  if (statuses.some(isTemporary)) {
    return reply(503, "Stripe could not be asked about this key")
  }
  const missing = PERMISSIONS.filter((_, i) => statuses[i] === 403).map(({ name, level }) => `${name} (${level})`)
  return missing.length === 0 ? null : reply(422, `This key is missing permissions: ${missing.join(", ")}`)
}

const hostOf = (endpoint: Row): string | null => {
  const url = text(endpoint["url"])
  return url !== null && URL.canParse(url) && new URL(url).pathname.endsWith("/events/v1/stripe") ? new URL(url).host : null
}

/** The address of another Supatype project that this Stripe account sends messages to. */
async function otherProject(ctx: FunctionContext, ownUrl: string | null): Promise<string | null> {
  const endpoints = list(bodyOf(await stripeGet(ctx, "webhook_endpoints?limit=100"))["data"]).filter(isRecord)
  return endpoints.filter((endpoint) => endpoint["url"] !== ownUrl).map(hostOf).find((host) => host !== null) ?? null
}

/** Two projects on one account would change each other's prices and hear of each other's sales. */
const sharedRefusal = (host: string): Response =>
  reply(422, `This Stripe account already takes payments for the Supatype project at ${host}. Use a separate Stripe account for ` +
    "each project. If that one has gone or has moved, delete its webhook in Stripe and try again")

/** A copy of a project for trying things out must not move real money. */
const COPY_REFUSAL = "This is a staging or preview copy of your project, so it takes only a test key, which starts with rk_test_. " +
  "Connect your live key in production"

async function makeEndpoint(ctx: FunctionContext, url: string, events: string[]): Promise<Endpoint | Response> {
  const answer = await stripePost(ctx, "webhook_endpoints", {
    url,
    api_version: STRIPE_VERSION,
    description: "Supatype",
    ...enabledEvents(events),
  })
  if (!answer.ok) return reply(isTemporary(answer.status) ? 503 : 422, answer.reason)
  return { secret: text(answer.body["secret"]), state: { endpoint: answer.body["id"] } }
}

/** A laptop cannot be reached by Stripe. The secret is then the one that `stripe listen` prints. */
function pastedSecret(secret: string | null): Endpoint | Response {
  if (secret !== null && !/^whsec_\w+$/.test(secret)) return reply(422, "A webhook signing secret starts with whsec_")
  return { secret, state: {} }
}

const LEAVING =
  "A key for another Stripe account ends access for everyone who subscribes through this one, while this account goes on " +
  "charging them. End those subscriptions in Stripe first. A new key for the same account changes nothing."

function detailsOf(key: string, other: string | null): Row {
  const facts = [{ label: "Key", value: `ends in ${key.slice(-4)}` }]
  if (isLive(key)) return { badge: "live", facts, notices: [], beforeLeaving: LEAVING }
  const shared = `The Supatype project at ${other} uses this Stripe account too. Each can change the other's prices and sees its sales.`
  return { badge: "test", facts, notices: ["This is a test key, so no real money moves.", ...(other === null ? [] : [shared])] }
}

async function connect(ctx: FunctionContext, key: string, asked: Row): Promise<Response> {
  const wrong = wrongKind(key)
  if (wrong !== null) return reply(422, wrong)
  if (asked["nonProduction"] === true && isLive(key)) return reply(422, COPY_REFUSAL)
  const given = withKey(ctx, key)
  const refusal = await refusalOf(given)
  if (refusal !== null) return refusal
  const url = text(asked["eventsUrl"])
  const other = await otherProject(given, url)
  if (other !== null && isLive(key)) return sharedRefusal(other)
  const events = list(asked["events"]).map(String)
  const endpoint = url === null ? pastedSecret(text(asked["eventSecret"])) : await makeEndpoint(given, url, events)
  if (endpoint instanceof Response) return endpoint
  const { secret, state } = endpoint
  return Response.json({ patch: { ...(secret !== null && { eventSecret: secret }), details: detailsOf(key, other), state } })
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
  if (asked["action"] === "connect") return connect(ctx, key, asked).catch(refusalFor)
  if (asked["action"] === "disconnect") return disconnect(ctx, key, record(asked["state"]))
  return reply(400, "Say whether to connect or disconnect")
}
