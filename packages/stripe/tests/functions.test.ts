import { beforeEach, describe, expect, it, vi } from "vitest"
import checkout from "../src/functions/stripe-checkout.js"
import portal from "../src/functions/stripe-portal.js"
import { context, KEY, OTHER, post, start, USER, type Fake } from "./fake.js"

const PRICE = "33333333-3333-4333-8333-333333333333"
let fake: Fake

beforeEach(() => {
  fake = start()
  fake.tables["stripe_products"] = [{ id: "p1", active: true, stripe_id: "prod_1" }]
  fake.tables["stripe_prices"] = [{ id: PRICE, product_id: "p1", every: "month", active: true, stripe_id: "price_1" }]
})

const buy = (body: object = {}, env = {}): Promise<Response> => checkout(post({ price: PRICE, ...body }), context(env))
const session = (): Record<string, string> => fake.sent("checkout/sessions")

describe("checkout", () => {
  it("opens a subscription checkout for the signed-in user", async () => {
    const res = await buy({ quantity: 3, successPath: "/thanks", cancelPath: "/plans" })
    expect(await res.json()).toEqual({ id: "cs_2", url: "https://stripe.test/cs_2" })
    expect(session()).toEqual({
      mode: "subscription",
      customer: "cus_1",
      "line_items[0][price]": "price_1",
      "line_items[0][quantity]": "3",
      "metadata[user_id]": USER,
      "subscription_data[metadata][user_id]": USER,
      allow_promotion_codes: "true",
      success_url: "https://shop.test/thanks",
      cancel_url: "https://shop.test/plans",
    })
  })

  it("follows the price's mode for a one-off", async () => {
    fake.tables["stripe_prices"] = [{ id: PRICE, product_id: "p1", every: "once", active: true, stripe_id: "price_1" }]
    await buy()
    expect(session()).toMatchObject({ mode: "payment", "payment_intent_data[metadata][user_id]": USER })
  })

  it("never takes an amount, a price of Stripe's or a user id from the browser", async () => {
    await buy({ amount: 1, unit_amount: 1, "line_items[0][price]": "price_cheap", user_id: OTHER, customer: "cus_x" })
    const form = JSON.stringify(session())
    expect(form).not.toMatch(/amount|price_cheap|cus_x/)
    expect(form).not.toContain(OTHER)
  })

  it.each([null, "anon-key", "forged"])("refuses the token %s with 401 before reading anything", async (token) => {
    const res = await checkout(post({ price: PRICE }, token), context())
    expect(res.status).toBe(401)
    expect(fake.asked.filter((call) => call.url.pathname !== "/auth/v1/user")).toEqual([])
  })

  it.each([0, 100, 1.5, "2", -1])("refuses the quantity %j", async (quantity) => {
    expect((await buy({ quantity })).status).toBe(400)
    expect(fake.stripeCalls()).toEqual([])
  })

  it.each([
    "//evil.com",
    "/\\evil.com",
    "\\\\evil.com",
    "https://evil.com",
    "evil.com",
    "javascript:alert(1)",
    "/\t/evil.com",
    "/a\nb",
    "",
    7,
  ])("refuses the return path %j", async (path) => {
    for (const key of ["successPath", "cancelPath"]) expect((await buy({ [key]: path })).status).toBe(400)
    expect(fake.stripeCalls()).toEqual([])
  })

  it.each([
    ["an inactive price", "stripe_prices", { active: false }],
    ["an inactive product", "stripe_products", { active: false }],
    ["a price not yet in Stripe", "stripe_prices", { stripe_id: null }],
    ["a product not yet in Stripe", "stripe_products", { stripe_id: null }],
  ])("refuses %s", async (_name, table, over) => {
    fake.tables[table] = fake.rows(table).map((row) => ({ ...row, ...over }))
    expect((await buy()).status).toBe(400)
    expect(fake.stripeCalls()).toEqual([])
  })

  it("keeps one Stripe customer for each user", async () => {
    await buy()
    await buy()
    expect(fake.stripeCalls().filter((call) => call === "POST customers")).toHaveLength(1)
    const made = fake.asked.find((call) => call.url.pathname === "/v1/customers")
    expect(made?.headers.get("idempotency-key")).toBe(`customer-${USER}-new`)
    expect(fake.rows("stripe_customers")).toEqual([{ id: "row_1", stripe_id: "cus_1", user_id: USER }])
  })

  it("makes a new customer when this Stripe account does not have the one kept", async () => {
    fake.tables["stripe_customers"] = [{ stripe_id: "cus_elsewhere", user_id: USER }]
    fake.failMissing("checkout/sessions", "customer")
    expect((await buy()).status).toBe(200)
    expect(session()["customer"]).toBe("cus_1")
    expect(fake.rows("stripe_customers")).toEqual([{ stripe_id: "cus_1", user_id: USER }])
  })

  it("does not make a customer when it is something else that is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    fake.tables["stripe_customers"] = [{ stripe_id: "cus_9", user_id: USER }]
    fake.failMissing("checkout/sessions", "line_items[0][price]")
    expect((await buy()).status).toBe(502)
    expect(fake.stripeCalls()).toEqual(["POST checkout/sessions"])
  })

  it("takes the site address from SITE_URL when there is no SITE_ADDRESS", async () => {
    await buy({}, { SITE_ADDRESS: undefined, SITE_URL: "https://other.test/app/" })
    expect(session()["success_url"]).toBe("https://other.test/app/")
    vi.stubEnv("SITE_URL", "https://worker.test")
    await buy({}, { SITE_ADDRESS: undefined })
    expect(session()["cancel_url"]).toBe("https://worker.test/")
  })

  it("sends buyers back to the address given in Studio, over any setting", async () => {
    fake.connection = [200, { key: KEY, siteAddress: "https://given.test/shop" }]
    await buy({}, { SITE_ADDRESS: "https://setting.test" })
    expect(session()["success_url"]).toBe("https://given.test/shop/")
  })

  it("uses the setting for a connection that holds no address", async () => {
    fake.connection = [200, { key: KEY }]
    await buy({}, { SITE_ADDRESS: "https://setting.test" })
    expect(session()["success_url"]).toBe("https://setting.test/")
  })

  it("says so when there is no site address", async () => {
    vi.stubEnv("SITE_URL", "")
    const res = await buy({}, { SITE_ADDRESS: undefined })
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ message: "The address of the site is not set. Add it to the Stripe connection in Studio, or set SITE_ADDRESS" })
  })

  it("sends nothing to Stripe without a key", async () => {
    const res = await buy({}, { STRIPE_SECRET_KEY: undefined })
    expect(await res.json()).toEqual({ message: "Stripe is not connected yet" })
    expect(fake.stripeCalls()).toEqual([])
  })

  it("keeps the key and Stripe's reasons out of the answer and the log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    fake.fail("/v1/customers", 401, `Invalid API Key provided: ${KEY}`)
    const res = await buy()
    expect(await res.json()).toEqual({ message: "The payment page could not be opened" })
    expect(log).toHaveBeenCalled()
    expect(log.mock.calls.flat().join(" ")).not.toContain(KEY)
  })
})

describe("portal", () => {
  const open = (body: object = {}, token: string | null = "user-token"): Promise<Response> =>
    portal(post(body, token), context())

  it("opens the caller's own billing page, found with their own token", async () => {
    fake.tables["stripe_customers"] = [
      { stripe_id: "cus_other", user_id: OTHER },
      { stripe_id: "cus_mine", user_id: USER },
    ]
    const res = await open({ returnPath: "/account", customer: "cus_other" })
    expect(await res.json()).toEqual({ url: "https://stripe.test/bps_1" })
    const form = { customer: "cus_mine", return_url: "https://shop.test/account" }
    expect(fake.sent("billing_portal/sessions")).toEqual(form)
    const read = fake.asked.find((call) => call.url.pathname === "/rest/v1/stripe_customers")
    expect(read?.headers.get("authorization")).toBe("Bearer user-token")
  })

  it("refuses a signed-out caller and a return address elsewhere", async () => {
    expect((await open({}, null)).status).toBe(401)
    expect((await open({ returnPath: "//evil.com" })).status).toBe(400)
    expect(fake.stripeCalls()).toEqual([])
  })

  it("has nothing to manage for someone who never paid", async () => {
    expect((await open()).status).toBe(404)
  })

  it("says there is nothing to manage when this Stripe account does not have the customer", async () => {
    fake.tables["stripe_customers"] = [{ stripe_id: "cus_elsewhere", user_id: USER }]
    fake.failMissing("billing_portal/sessions", "customer")
    expect((await portal(post({}), context())).status).toBe(404)
  })
})
