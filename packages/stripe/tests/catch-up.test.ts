import { beforeEach, describe, expect, it, vi } from "vitest"
import stripeCatchUp from "../src/hooks/stripe-catch-up.js"
import type { Row } from "../src/shared/context.js"
import { record, text } from "../src/shared/values.js"
import { context, OTHER, post, start, USER, type Fake } from "./fake.js"

const NOW = 1_800_000_000
const DAY = 86_400
const P1 = "aaaaaaaa-0000-4000-8000-000000000001"
const R1 = "aaaaaaaa-0000-4000-8000-000000000002"

let fake: Fake
beforeEach(() => {
  vi.useFakeTimers({ now: NOW * 1000, toFake: ["Date"] })
  vi.spyOn(console, "error").mockImplementation(() => {})
  fake = start()
  fake.connection = [200, { key: "rk_test_studio" }]
  for (const path of ["products", "prices", "customers", "subscriptions", "checkout/sessions", "invoices", "events"]) fake.lists[path] = []
})

const call = (cursor: string, over: object = {}): Promise<Response> =>
  stripeCatchUp(post({ integration: "stripe", cursor, events: ["invoice.paid"], ...over }, null), context())

/** Calls it as the server does, until it says it is done. */
async function run(cursor = "", over: object = {}): Promise<{ cursor: string; steps: string[] }> {
  const steps: string[] = []
  for (let at = cursor; steps.length < 40; ) {
    const res = await call(at, over)
    if (res.status !== 200) throw new Error(`${res.status} ${await res.text()}`)
    const patch = record(record(await res.json())["patch"])
    at = text(patch["cursor"]) ?? ""
    steps.push(String(record(JSON.parse(at))["step"]))
    if (patch["done"] === true) return { cursor: at, steps }
  }
  throw new Error("it never finished")
}

const since = (seconds: number): string => JSON.stringify({ since: seconds })
const at = (place: object): string => JSON.stringify({ all: false, after: null, since: NOW - DAY, started: NOW, ...place })

const product = (over: Row = {}): Row => ({ id: "prod_1", active: true, name: "Plan", description: null, metadata: {}, ...over })
const price = (over: Row = {}): Row => ({
  id: "price_1",
  product: "prod_1",
  active: true,
  type: "recurring",
  billing_scheme: "per_unit",
  unit_amount: 1999,
  currency: "gbp",
  recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
  metadata: {},
  ...over,
})

const PRODUCTS = at({ all: true, step: "products" })

describe("the first run", () => {
  it("copies in products and prices, and marks Stripe's with our ids", async () => {
    fake.lists["products"] = [product()]
    fake.lists["prices"] = [price()]
    fake.records.set("products/prod_1", product())
    fake.records.set("prices/price_1", price())
    await run()
    expect(fake.rows("stripe_products")).toEqual([{ id: "row_1", name: "Plan", description: null, active: true, stripe_id: "prod_1" }])
    expect(fake.rows("stripe_prices")).toEqual([
      { id: "row_1", product_id: "row_1", amount: "19.99", currency: "gbp", every: "month", active: true, stripe_id: "price_1" },
    ])
    expect(fake.sent("products/prod_1")).toEqual({ "metadata[supatype_id]": "row_1" })
    expect(fake.sent("prices/price_1")).toEqual({ "metadata[supatype_id]": "row_1" })
  })

  it("does not copy one twice when an earlier try stopped before marking it", async () => {
    fake.lists["products"] = [product()]
    fake.fail("POST /v1/products/prod_1", 500)
    expect((await call(PRODUCTS)).status).toBe(503)
    expect((await call(PRODUCTS)).status).toBe(200)
    expect(fake.rows("stripe_products")).toHaveLength(1)
    expect(fake.sent("products/prod_1")).toEqual({ "metadata[supatype_id]": "row_1" })
  })

  it("leaves a product that is marked already or switched off", async () => {
    fake.lists["products"] = [product({ metadata: { supatype_id: P1 } }), product({ id: "prod_2", active: false })]
    await call(PRODUCTS)
    expect(fake.rows("stripe_products")).toEqual([])
  })

  it.each([
    ["tiers", { billing_scheme: "tiered", unit_amount: null }],
    ["fractions of a penny", { unit_amount: null }],
    ["a currency that is not offered", { currency: "kwd" }],
    ["every three months", { recurring: { interval: "month", interval_count: 3, usage_type: "licensed" } }],
    ["every week", { recurring: { interval: "week", interval_count: 1, usage_type: "licensed" } }],
    ["by use", { recurring: { interval: "month", interval_count: 1, usage_type: "metered" } }],
    ["for packs", { transform_quantity: { divide_by: 10 } }],
    ["of a product that is not here", { product: "prod_other" }],
    ["marked already", { metadata: { supatype_id: R1 } }],
  ])("leaves a price with %s", async (_name, over) => {
    fake.tables["stripe_products"] = [{ id: P1, stripe_id: "prod_1" }]
    fake.lists["prices"] = [price(over)]
    await call(at({ all: true, step: "prices" }))
    expect(fake.rows("stripe_prices")).toEqual([])
  })

  it("leaves out a row the database refuses, and carries on", async () => {
    fake.lists["products"] = [product({ id: "prod_odd" }), product()]
    fake.fail("POST /rest/v1/stripe_products", 400)
    expect((await call(PRODUCTS)).status).toBe(200)
    expect(fake.rows("stripe_products")).toMatchObject([{ stripe_id: "prod_1" }])
  })

  it("carries on past a product Stripe will not let us mark, and past a customer that is another user's", async () => {
    fake.lists["products"] = [product({ id: "prod_odd" }), product()]
    fake.fail("POST /v1/products/prod_odd", 400, "Metadata can have at most 50 keys")
    expect((await call(PRODUCTS)).status).toBe(200)
    expect(fake.sent("products/prod_1")).toHaveProperty("metadata[supatype_id]")
    fake.lists["customers"] = [{ id: "cus_odd", metadata: { user_id: OTHER } }, { id: "cus_1", metadata: { user_id: USER } }]
    fake.fail("POST /rest/v1/stripe_customers", 409)
    expect((await call(at({ all: true, step: "customers" }))).status).toBe(200)
    expect(fake.rows("stripe_customers")).toMatchObject([{ stripe_id: "cus_1" }])
  })

  it("does not pass over a record when the key may not change it", async () => {
    fake.lists["products"] = [product()]
    fake.fail("POST /v1/products/prod_1", 403)
    expect((await call(PRODUCTS)).status).toBe(422)
  })

  it("does not pass over a record when the database is down", async () => {
    fake.lists["products"] = [product()]
    fake.fail("POST /rest/v1/stripe_products", 503)
    await expect(call(PRODUCTS)).rejects.toThrow("503")
  })

  it("marks payments from before connecting, and not the ones after", async () => {
    const session = (id: string, created: number): Row => ({
      id, mode: "payment", payment_status: "paid", amount_total: 500, currency: "gbp", created, metadata: { user_id: USER },
    })
    fake.lists["checkout/sessions"] = [session("cs_new", NOW + 5), session("cs_old", NOW - 5)]
    fake.lists["invoices"] = [
      {
        id: "in_1", amount_paid: 900, currency: "gbp", status_transitions: { paid_at: NOW - 9 },
        parent: { subscription_details: { subscription: "sub_1", metadata: { user_id: USER } } },
      },
    ]
    fake.lists["subscriptions"] = [{ id: "sub_1", status: "active", metadata: { user_id: USER } }]
    await run()
    const payments = fake.rows("stripe_payments").map((row) => [row["stripe_id"], row["imported"]])
    expect(Object.fromEntries(payments)).toEqual({ cs_new: false, cs_old: true, in_1: true })
    expect(fake.rows("stripe_checkout_sessions")).toHaveLength(2)
    expect(fake.rows("stripe_subscriptions")).toMatchObject([{ stripe_id: "sub_1", user_id: USER }])
  })

  it("goes through every page", async () => {
    fake.lists["customers"] = Array.from({ length: 101 }, (_, i) => ({ id: `cus_${i}`, metadata: i === 100 ? { user_id: USER } : {} }))
    const { steps } = await run()
    expect(steps.filter((step) => step === "customers")).toHaveLength(2)
    expect(fake.rows("stripe_customers")).toMatchObject([{ stripe_id: "cus_100", user_id: USER }])
  })

  it("keeps a user's customer, unless this account does not know it", async () => {
    fake.lists["customers"] = [{ id: "cus_new", metadata: { user_id: USER } }]
    fake.tables["stripe_customers"] = [{ stripe_id: "cus_kept", user_id: USER }]
    fake.records.set("customers/cus_kept", { id: "cus_kept" })
    await call(at({ all: true, step: "customers" }))
    expect(fake.rows("stripe_customers")).toEqual([{ stripe_id: "cus_kept", user_id: USER }])
    fake.records.set("customers/cus_kept", { id: "cus_kept", deleted: true })
    await call(at({ all: true, step: "customers" }))
    expect(fake.rows("stripe_customers")).toEqual([{ stripe_id: "cus_new", user_id: USER }])
  })

  const held = (): void => {
    fake.tables["stripe_checkout_sessions"] = [
      { stripe_id: "cs_test_1", payment_status: "paid" },
      { stripe_id: "cs_live_1", payment_status: "paid" },
    ]
    fake.tables["stripe_subscriptions"] = [
      { stripe_id: "sub_test", status: "active", test: true, synced_at: new Date((NOW - 9) * 1000).toISOString() },
      { stripe_id: "sub_old", status: "active", test: false, synced_at: new Date((NOW - 9) * 1000).toISOString() },
      { stripe_id: "sub_now", status: "active", test: false, synced_at: new Date((NOW + 1) * 1000).toISOString() },
    ]
  }

  it("stops test purchases unlocking anything once a live key is connected", async () => {
    held()
    fake.connection = [200, { key: "rk_live_studio" }]
    await call("")
    expect(fake.rows("stripe_checkout_sessions").map((row) => row["payment_status"])).toEqual(["test", "paid"])
    expect(fake.rows("stripe_subscriptions").map((row) => row["status"])).toEqual(["test", "active", "active"])
    await call(at({ all: true, step: "leftovers" }))
    expect(fake.rows("stripe_subscriptions").map((row) => row["status"])).toEqual(["test", "missing", "active"])
  })

  it("waits when it cannot tell whether the key is a live one", async () => {
    held()
    fake.connection = [500, {}]
    expect((await call("")).status).toBe(503)
  })

  it("never touches real purchases when a test key is connected", async () => {
    held()
    await call("")
    await call(at({ all: true, step: "leftovers" }))
    expect(fake.calls.filter((made) => made.method === "PATCH")).toEqual([])
  })
})

const ROW: Row = { id: P1, name: "Plan", description: "", active: true, stripe_id: "prod_1" }
const PRICE: Row = { id: R1, product_id: P1, amount: "19.99", currency: "gbp", every: "once", active: true, stripe_id: "price_1" }
const CODE: Row = { id: R1, code: "HALF", percent_off: "50", lasts: "once", active: true, stripe_id: "promo_1" }

describe("going back to an account that was connected before", () => {
  const ONCE = { type: "one_time", recurring: null, metadata: { supatype_id: R1 } }

  it("takes back the products and prices it made there, and makes no second ones", async () => {
    fake.tables["stripe_products"] = [{ ...ROW, stripe_id: "prod_gone" }]
    fake.tables["stripe_prices"] = [{ ...PRICE, stripe_id: "price_gone" }]
    const marked = product({ metadata: { supatype_id: P1 } })
    const right = price(ONCE)
    fake.lists["products"] = [marked]
    fake.lists["prices"] = [price({ ...ONCE, id: "price_old", active: false, unit_amount: 500 }), right]
    fake.records.set("products/prod_1", marked)
    fake.records.set("prices/price_1", right)
    await run()
    expect(fake.rows("stripe_products")).toMatchObject([{ stripe_id: "prod_1" }])
    expect(fake.rows("stripe_prices")).toMatchObject([{ stripe_id: "price_1" }])
    expect(fake.stripeCalls().filter((made) => made.startsWith("POST"))).toEqual([])
  })

  it("leaves a row whose own record is there", async () => {
    fake.tables["stripe_products"] = [{ ...ROW, stripe_id: "prod_now" }]
    fake.records.set("products/prod_now", product({ id: "prod_now" }))
    fake.lists["products"] = [product({ metadata: { supatype_id: P1 } })]
    await call(PRODUCTS)
    expect(fake.rows("stripe_products")).toMatchObject([{ stripe_id: "prod_now" }])
  })

  it.each([
    ["switches off a working code that the row no longer names", "promo_now", ["POST promotion_codes/promo_1"]],
    ["leaves the one it does name", "promo_1", []],
  ])("%s", async (_name, held, posted) => {
    fake.tables["stripe_discounts"] = [{ ...CODE, stripe_id: held }]
    fake.lists["promotion_codes"] = [
      { id: "promo_1", metadata: { supatype_id: R1 } },
      { id: "promo_theirs", metadata: {} },
      { id: "promo_other", metadata: { supatype_id: P1 } },
    ]
    await call(at({ all: true, step: "codes" }))
    expect(fake.stripeCalls()).toEqual(["GET promotion_codes", ...posted])
    if (posted.length > 0) expect(fake.sent("promotion_codes/promo_1")).toEqual({ active: "false" })
  })

  it.each([
    ["with the uses that are left", 10, "3"],
    ["not at all once it is used up", 7, null],
  ])("makes a code again %s", async (_name, most, left) => {
    fake.tables["stripe_discounts"] = [{ ...CODE, max_uses: most, stripe_id: "promo_gone" }]
    fake.lists["promotion_codes"] = [
      { id: "promo_1", times_redeemed: 3, metadata: { supatype_id: R1, used_before: "4" } },
      { id: "promo_0", times_redeemed: 4, metadata: { supatype_id: R1, used_before: "0" } },
      { id: "promo_theirs", times_redeemed: 9, metadata: {} },
    ]
    await call(at({ step: "matchCodes" }))
    if (left === null) expect(fake.stripeCalls()).not.toContain("POST promotion_codes")
    else expect(fake.sent("promotion_codes")).toMatchObject({ max_redemptions: left, "metadata[supatype_id]": R1 })
  })
})

describe("matching Stripe to Studio", () => {
  const row = ROW

  it.each([
    ["amount", { unit_amount: 999 }],
    ["currency", { currency: "usd" }],
    ["wait", { type: "recurring", recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } }],
    ["product", { product: "prod_other" }],
  ])("makes a price again when Stripe's has another %s", async (_name, over) => {
    fake.tables["stripe_products"] = [row]
    fake.tables["stripe_prices"] = [{ ...PRICE, stripe_id: "price_odd" }]
    fake.records.set("prices/price_odd", price({ type: "one_time", recurring: null, ...over }))
    await call(at({ step: "matchPrices" }))
    expect(fake.sent("prices")).toMatchObject({ product: "prod_1", unit_amount: "1999", currency: "gbp" })
    expect(fake.rows("stripe_prices")).toMatchObject([{ stripe_id: "price_1" }])
  })

  it.each([
    ["found", "GET /v1/prices/price_odd"],
    ["made again", "POST /v1/prices"],
  ])("leaves a price that someone saves while it is being %s", async (_name, when) => {
    fake.tables["stripe_products"] = [row]
    fake.tables["stripe_prices"] = [{ ...PRICE, stripe_id: "price_odd" }]
    fake.records.set("prices/price_odd", price({ type: "one_time", recurring: null, unit_amount: 999 }))
    const held = fake.fetch
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const res = await held(url, init)
      if (`${init?.method ?? "GET"} ${new URL(url).pathname}` === when) {
        fake.tables["stripe_prices"] = [{ ...PRICE, stripe_id: "price_saved" }]
      }
      return res
    })
    await call(at({ step: "matchPrices" }))
    expect(fake.rows("stripe_prices")).toMatchObject([{ stripe_id: "price_saved" }])
    expect(fake.stripeCalls()).toHaveLength(when.startsWith("GET") ? 1 : 2)
  })

  it("leaves a price that charges the same", async () => {
    fake.tables["stripe_products"] = [row]
    fake.tables["stripe_prices"] = [PRICE]
    fake.records.set("prices/price_1", price({ type: "one_time", recurring: null }))
    await call(at({ step: "matchPrices" }))
    expect(fake.stripeCalls()).toEqual(["GET prices/price_1"])
  })

  it("corrects what was changed in Stripe, and leaves what matches", async () => {
    fake.tables["stripe_products"] = [row]
    fake.records.set("products/prod_1", product())
    await call(at({ step: "matchProducts" }))
    expect(fake.stripeCalls()).toEqual(["GET products/prod_1"])
    fake.records.set("products/prod_1", product({ name: "Changed", description: "Words", active: false }))
    await call(at({ step: "matchProducts" }))
    expect(fake.sent("products/prod_1")).toEqual({ active: "true", name: "Plan", description: "" })
  })

  it("makes again what this account does not have, products before prices", async () => {
    fake.tables["stripe_products"] = [row]
    fake.tables["stripe_prices"] = [PRICE]
    await run(since(NOW - DAY))
    expect(fake.rows("stripe_products")[0]?.["stripe_id"]).toMatch(/^prod_/)
    expect(fake.sent("prices")).toMatchObject({ product: fake.rows("stripe_products")[0]?.["stripe_id"], unit_amount: "1999" })
    expect(fake.rows("stripe_prices")[0]?.["stripe_id"]).not.toBe("price_1")
  })

  it("skips one that Stripe refuses, and stops when Stripe is down", async () => {
    fake.tables["stripe_products"] = [row, { ...row, id: R1, stripe_id: "prod_2" }]
    fake.records.set("products/prod_1", product({ name: "x" }))
    fake.records.set("products/prod_2", product({ name: "x" }))
    fake.fail("POST /v1/products/prod_1", 400)
    expect((await call(at({ step: "matchProducts" }))).status).toBe(200)
    expect(fake.sent("products/prod_2")).toEqual({ name: "Plan" })
    fake.fail("POST /v1/products/prod_1", 500)
    expect((await call(at({ step: "matchProducts" }))).status).toBe(503)
  })

  it("does not put back a change someone saved meanwhile", async () => {
    fake.tables["stripe_products"] = [row]
    const live = product({ name: "New name" })
    fake.records.set("products/prod_1", live)
    const held = fake.fetch
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const res = await held(url, init)
      if (url.includes("/v1/products/prod_1")) fake.tables["stripe_products"] = [{ ...row, name: "New name" }]
      return res
    })
    await call(at({ step: "matchProducts" }))
    expect(fake.stripeCalls()).toEqual(["GET products/prod_1"])
  })

  it.each([
    ["has ended", { active: false, expires_at: NOW - 1 }, undefined],
    ["has been used up", { active: false, max_redemptions: 2, times_redeemed: 2 }, undefined],
    ["was switched off in Stripe", { active: false, max_redemptions: 2, times_redeemed: 1 }, "true"],
  ])("handles a code that %s", async (_name, found, sent) => {
    fake.tables["stripe_discounts"] = [CODE]
    fake.records.set("promotion_codes/promo_1", { id: "promo_1", ...found })
    await call(at({ step: "matchCodes" }))
    const posted = fake.asked.find((made) => made.method === "POST")
    expect(posted?.form["active"]).toBe(sent)
  })

  it("does not make an ended code again", async () => {
    fake.tables["stripe_discounts"] = [{ ...CODE, ends_at: new Date((NOW - 9) * 1000).toISOString() }]
    await call(at({ step: "matchCodes" }))
    expect(fake.stripeCalls()).toEqual(["GET promotion_codes/promo_1"])
  })
})

describe("every later run", () => {
  const event = (type: string, id: string): Row => ({ id: `evt_${type}_${id}`, type, data: { object: { id } } })

  it("saves what was missed, once for each record, and looks back an hour further next time", async () => {
    fake.lists["events"] = [event("customer.subscription.updated", "sub_1"), event("customer.subscription.created", "sub_1")]
    fake.records.set("subscriptions/sub_1", { id: "sub_1", status: "active", metadata: { user_id: USER } })
    const { cursor, steps } = await run(since(NOW - DAY))
    expect(steps).toEqual(["matchProducts", "matchPrices", "matchCodes", "endpoint", "undefined"])
    expect(fake.rows("stripe_subscriptions")).toMatchObject([{ stripe_id: "sub_1", status: "active" }])
    expect(fake.stripeCalls().filter((made) => made === "GET subscriptions/sub_1")).toHaveLength(1)
    expect(fake.asked[0]?.url.searchParams.get("created[gte]")).toBe(String(NOW - DAY))
    expect(JSON.parse(cursor)).toEqual({ since: NOW - 3600 })
  })

  it("counts a payment it missed as news", async () => {
    fake.lists["events"] = [event("checkout.session.completed", "cs_1")]
    fake.records.set("checkout/sessions/cs_1", {
      id: "cs_1", mode: "payment", payment_status: "paid", amount_total: 500, currency: "gbp", created: NOW - 99,
    })
    await run(since(NOW - DAY))
    expect(fake.rows("stripe_payments")).toMatchObject([{ stripe_id: "cs_1", imported: false }])
  })

  it.each([
    ["Stripe has dropped the events since", since(NOW - 30 * DAY), "products"],
    ["the place cannot be read", "{oops", "products"],
    ["it stopped on the last step a day ago", at({ step: "endpoint", started: NOW - DAY }), "matchProducts"],
    ["the first run stopped on its last step a day ago", at({ all: true, step: "endpoint", started: NOW - DAY }), "matchProducts"],
    ["it stopped a moment ago", at({ step: "matchCodes" }), "endpoint"],
    ["a big first copy stopped a day ago", at({ all: true, step: "sessions", started: NOW - DAY }), "invoices"],
  ])("goes on from the right place when %s", async (_name, cursor, next) => {
    const patch = record(record(await (await call(cursor)).json())["patch"])
    expect(record(JSON.parse(String(patch["cursor"])))["step"]).toBe(next)
  })
})

describe("the address Stripe sends messages to", () => {
  const check = (found: Row | null, events = ["invoice.paid", "charge.refunded"]): Promise<Response> => {
    if (found !== null) fake.records.set("webhook_endpoints/we_1", found)
    return call(at({ step: "endpoint" }), { events, state: { endpoint: "we_1" } })
  }

  it("is left alone when it is right, in any order", async () => {
    await check({ status: "enabled", enabled_events: ["charge.refunded", "invoice.paid"] })
    expect(fake.stripeCalls()).toEqual(["GET webhook_endpoints/we_1"])
  })

  it.each([
    ["switched off", { status: "disabled", enabled_events: ["charge.refunded", "invoice.paid"] }],
    ["missing a type the project now listens to", { status: "enabled", enabled_events: ["invoice.paid"] }],
  ])("is put right when it is %s", async (_name, found) => {
    await check(found)
    expect(fake.sent("webhook_endpoints/we_1")).toEqual({
      disabled: "false", "enabled_events[0]": "invoice.paid", "enabled_events[1]": "charge.refunded",
    })
  })

  it("says what to do when someone deleted it", async () => {
    const res = await check(null)
    expect(res.status).toBe(422)
    expect(record(await res.json())["message"]).toContain("Connect the key again")
  })
})

it.each([[401, 422], [403, 422], [429, 503], [500, 503]])("answers a %i from Stripe with %i", async (stripe, answered) => {
  fake.fail("/v1/products", stripe)
  expect((await call(PRODUCTS)).status).toBe(answered)
})
