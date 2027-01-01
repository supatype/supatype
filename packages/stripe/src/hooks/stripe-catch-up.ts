// Copies in what a Stripe account already has, and every night after that repairs what was missed. The
// server calls it again and again, one page at a time, until it says that it is done.
import { nextPlace, placeOf, type Place, type StepName } from "../shared/catch-up-place.js"
import type { FunctionContext, Row } from "../shared/context.js"
import { customerOfUser, keepCustomer } from "../shared/customer.js"
import { each } from "../shared/each.js"
import { SAVED_EVENTS } from "../shared/events.js"
import { bodyOf, current, pageOf, SendAgain } from "../shared/fetched.js"
import { importPrice, importProduct } from "../shared/importing.js"
import { isLive, stripeKey } from "../shared/key.js"
import { match, SHELVES, type Shelf } from "../shared/matching.js"
import { jsonOf, reply } from "../shared/net.js"
import { restRead, restWrite } from "../shared/rest.js"
import { saveEvent, saveInvoice, saveSession, saveSubscription, sessionParts, type Copy } from "../shared/save.js"
import { stripePath, stripePost } from "../shared/stripe.js"
import { list, record, text, uuid } from "../shared/values.js"

interface Run {
  ctx: FunctionContext
  place: Place
  /** When this project was connected, for telling old payments from new ones. */
  connected: string
  events: string[]
  endpoint: string | null
}

/** Does one page and answers where the next one starts, or null when the step is finished. */
type Step = (run: Run) => Promise<string | null>

const ROWS_AT_ONCE = 25

const copying = (path: string, save: (run: Run, object: Row, copy: Copy) => Promise<void>): Step => async (run) => {
  const copy = { syncedAt: new Date().toISOString(), connected: run.connected }
  const page = await pageOf(run.ctx, path, run.place.after)
  await each(page.rows, (object) => save(run, object, copy))
  return page.next
}

const matching = (shelf: Shelf): Step => async ({ ctx, place }) => {
  const after = place.after === null ? "" : `&id=gt.${place.after}`
  const rows = await restRead(ctx, `${shelf.table}?select=*&order=id&limit=${ROWS_AT_ONCE}${after}`)
  await each(rows, (row) => match(ctx, shelf, row))
  return rows.length < ROWS_AT_ONCE ? null : text(rows.at(-1)?.["id"])
}

/** A user's customer stays the one they have, unless this account does not know it. */
async function adoptCustomer(ctx: FunctionContext, customer: Row): Promise<void> {
  const userId = uuid(record(customer["metadata"])["user_id"])
  const id = text(customer["id"])
  if (userId === null || id === null) return
  const held = await customerOfUser(ctx, userId)
  if (held === id || (held !== null && (await current(ctx, `customers/${encodeURIComponent(held)}`)) !== null)) return
  await keepCustomer(ctx, userId, id, held)
}

const TYPES = SAVED_EVENTS.map((type) => `types[]=${type}`).join("&")

/** One record can be in many events. It is saved as it is now, so once is enough. */
function onePerRecord(events: Row[]): Row[] {
  return [...new Map(events.map((event) => [record(record(event["data"])["object"])["id"], event])).values()]
}

async function replayEvents({ ctx, place }: Run): Promise<string | null> {
  const page = await pageOf(ctx, `events?limit=100&created[gte]=${place.since}&${TYPES}`, place.after)
  await each(onePerRecord(page.rows), (event) => saveEvent(ctx, event))
  return page.next
}

/**
 * With a real key connected, what was bought with a test one must not unlock anything. A subscription does
 * not say which it is, but every one this account has was just copied, so an older copy is another account's.
 */
async function setAsideTests({ ctx, connected }: Run): Promise<null> {
  const held = await stripeKey(ctx)
  if (!("key" in held) || !isLive(held.key)) return null
  const tests = "stripe_checkout_sessions?stripe_id=like.cs_test_*&payment_status=neq.test&select=id"
  await restWrite(ctx, tests, { method: "PATCH", body: { payment_status: "test" } })
  const others = `stripe_subscriptions?synced_at=lt.${encodeURIComponent(connected)}&status=neq.missing&select=id`
  await restWrite(ctx, others, { method: "PATCH", body: { status: "missing" } })
  return null
}

const sameList = (one: string[], other: string[]): boolean => [...one].sort().join() === [...other].sort().join()

/** Keeps the address Stripe sends its messages to switched on, and sent the types the project has handlers for. */
async function checkEndpoint({ ctx, endpoint, events }: Run): Promise<null> {
  if (endpoint === null || events.length === 0) return null
  const path = stripePath("webhook_endpoints", endpoint)
  const found = await current(ctx, path)
  if (found === null) {
    throw new SendAgain("Stripe no longer sends this project messages, as its webhook was deleted. Connect the key again to make a new one", 404)
  }
  if (found["status"] === "enabled" && sameList(list(found["enabled_events"]).map(String), events)) return null
  const types = Object.fromEntries(events.map((type, i) => [`enabled_events[${i}]`, type]))
  bodyOf(await stripePost(ctx, path, { disabled: "false", ...types }))
  return null
}

const STEPS: Readonly<Record<StepName, Step>> = {
  products: copying("products?active=true&limit=100", ({ ctx }, product) => importProduct(ctx, product)),
  prices: copying("prices?limit=100", ({ ctx }, price) => importPrice(ctx, price)),
  matchProducts: matching(SHELVES.products),
  matchPrices: matching(SHELVES.prices),
  matchCodes: matching(SHELVES.codes),
  customers: copying("customers?limit=100", ({ ctx }, customer) => adoptCustomer(ctx, customer)),
  subscriptions: copying("subscriptions?status=all&limit=100", ({ ctx }, object, copy) => saveSubscription(ctx, object, copy)),
  sessions: copying(`checkout/sessions?status=complete&limit=50&${sessionParts("data.")}`, ({ ctx }, object, copy) =>
    saveSession(ctx, object, copy)),
  invoices: copying("invoices?status=paid&limit=100", ({ ctx }, invoice, { connected }) => saveInvoice(ctx, invoice, connected)),
  leftovers: setAsideTests,
  events: replayEvents,
  endpoint: checkEndpoint,
}

/** A refusal that trying again will not change is told to the person. Anything else is tried again soon. */
function failed(error: unknown): Response {
  if (!(error instanceof SendAgain)) throw error
  const { message, status } = error
  return reply(status >= 400 && status < 500 && status !== 429 ? 422 : 503, message)
}

export default async function stripeCatchUp(req: Request, ctx: FunctionContext): Promise<Response> {
  const asked = record(await jsonOf(req))
  const place = placeOf(text(asked["cursor"]) ?? "", Math.floor(Date.now() / 1000))
  const run: Run = {
    ctx,
    place,
    connected: new Date(place.started * 1000).toISOString(),
    events: list(asked["events"]).map(String),
    endpoint: text(record(asked["state"])["endpoint"]),
  }
  try {
    return Response.json({ patch: nextPlace(place, await STEPS[place.step](run)) })
  } catch (error) {
    return failed(error)
  }
}
