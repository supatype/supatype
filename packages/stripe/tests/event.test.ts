import { beforeEach, describe, expect, it, vi } from "vitest"
import stripeEvent from "../src/hooks/stripe-event.js"
import type { Row } from "../src/shared/context.js"
import { context, post, start, USER, type Fake } from "./fake.js"

const PRICE = "33333333-3333-4333-8333-333333333333"
const stripePrice = { id: "price_1", metadata: { supatype_id: PRICE } }

let fake: Fake
beforeEach(() => {
  vi.useRealTimers()
  fake = start()
})

const deliver = (type: string, object: Row, env = {}): Promise<Response> =>
  stripeEvent(post({ object: { type, data: { object } } }, null), context(env))

const SESSION_PATH = "checkout/sessions/cs_1"
const session = (over: Row = {}): Row => ({
  id: "cs_1",
  mode: "payment",
  payment_status: "paid",
  amount_total: 1999,
  currency: "gbp",
  created: 1_800_000_000,
  metadata: { user_id: USER },
  line_items: { data: [{ price: stripePrice }] },
  payment_intent: { latest_charge: { id: "ch_1", disputed: false, refunded: false, created: 1_800_000_100 } },
  ...over,
})

const subscription = (over: Row = {}): Row => ({
  id: "sub_1",
  status: "active",
  metadata: { user_id: USER },
  cancel_at_period_end: false,
  cancel_at: null,
  items: { data: [{ price: stripePrice, current_period_end: 1_800_000_000 }] },
  ...over,
})

const invoice = (over: Row = {}): Row => ({
  id: "in_1",
  amount_paid: 900,
  currency: "gbp",
  status_transitions: { paid_at: 1_800_000_000 },
  parent: { type: "subscription_details", subscription_details: { subscription: "sub_1", metadata: { user_id: USER } } },
  lines: { data: [{ pricing: { price_details: { price: "price_1" } } }] },
  ...over,
})

describe("what is saved", () => {
  it("is what Stripe says now, not what the message says", async () => {
    fake.records.set("subscriptions/sub_1", subscription({ status: "canceled" }))
    await deliver("customer.subscription.updated", { id: "sub_1", status: "active", metadata: { user_id: "forged" } })
    expect(fake.rows("stripe_subscriptions")).toEqual([
      {
        id: "row_1",
        stripe_id: "sub_1",
        status: "canceled",
        price: PRICE,
        current_period_end: new Date(1_800_000_000_000).toISOString(),
        cancel_at_period_end: false,
        test: false,
        user_id: USER,
        synced_at: expect.any(String) as unknown,
      },
    ])
  })

  it("reads a planned cancellation that arrives as a date", async () => {
    fake.records.set("subscriptions/sub_1", subscription({ cancel_at: 1_800_000_000, livemode: false }))
    await deliver("customer.subscription.updated", { id: "sub_1" })
    expect(fake.rows("stripe_subscriptions")[0]).toMatchObject({ cancel_at_period_end: true, test: true })
  })

  it("treats a user id that is not a uuid as none", async () => {
    fake.records.set("subscriptions/sub_1", subscription({ metadata: { user_id: "admin" } }))
    await deliver("customer.subscription.created", { id: "sub_1" })
    expect(fake.rows("stripe_subscriptions")[0]).toMatchObject({ user_id: null })
  })

  it.each(["../../v1/customers", "sub_1/../cus_1", "sub_1?x=1", ""])("never puts the id %j in a URL", async (id) => {
    const res = await deliver("customer.subscription.updated", { id })
    expect(res.status).toBe(200)
    expect(fake.asked).toEqual([])
  })

  it("ignores a type it does not save, and a record Stripe does not have", async () => {
    await deliver("payment_intent.created", { id: "pi_1" })
    expect(fake.asked).toEqual([])
    const res = await deliver("customer.subscription.deleted", { id: "sub_gone" })
    expect(res.status).toBe(200)
    expect(fake.rows("stripe_subscriptions")).toEqual([])
  })
})

describe("an older fetch", () => {
  const held = (synced_at: string): Row => ({ stripe_id: "sub_1", status: "canceled", synced_at })

  it("does not overwrite a newer one, and asks to be sent again when they differ", async () => {
    fake.tables["stripe_subscriptions"] = [held("2999-01-01T00:00:00.000Z")]
    fake.records.set("subscriptions/sub_1", subscription())
    vi.spyOn(console, "error").mockImplementation(() => {})
    const res = await deliver("customer.subscription.updated", { id: "sub_1" })
    expect(res.status).toBe(503)
    expect(fake.rows("stripe_subscriptions")).toEqual([held("2999-01-01T00:00:00.000Z")])
  })

  it("is done when the newer row already says the same", async () => {
    const same = {
      stripe_id: "sub_1",
      status: "active",
      price: PRICE,
      current_period_end: "2027-01-15T08:00:00+00:00",
      cancel_at_period_end: false,
      test: false,
      user_id: USER,
      synced_at: "2999-01-01T00:00:00+00:00",
    }
    fake.tables["stripe_subscriptions"] = [{ ...same }]
    fake.records.set("subscriptions/sub_1", subscription())
    const res = await deliver("customer.subscription.updated", { id: "sub_1" })
    expect(res.status).toBe(200)
    expect(fake.rows("stripe_subscriptions")).toEqual([same])
  })

  it("is overwritten by a newer one", async () => {
    fake.tables["stripe_subscriptions"] = [held("2000-01-01T00:00:00.000Z")]
    fake.records.set("subscriptions/sub_1", subscription())
    await deliver("customer.subscription.updated", { id: "sub_1" })
    expect(fake.rows("stripe_subscriptions")).toMatchObject([{ status: "active" }])
  })

  it("is stamped before the fetch starts", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-01T00:00:00.000Z"), toFake: ["Date"] })
    fake.records.set("subscriptions/sub_1", subscription())
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const res = await fake.fetch(url, init)
      if (url.includes("/v1/subscriptions/")) vi.setSystemTime(new Date("2027-01-01T00:01:00.000Z"))
      return res
    })
    await deliver("customer.subscription.updated", { id: "sub_1" })
    expect(fake.rows("stripe_subscriptions")[0]).toMatchObject({ synced_at: "2027-01-01T00:00:00.000Z" })
  })

  it("that added the row between our update and our insert is still overwritten", async () => {
    fake.records.set("subscriptions/sub_1", subscription())
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") fake.tables["stripe_subscriptions"] = [held("2000-01-01T00:00:00.000Z")]
      return fake.fetch(url, init)
    })
    await deliver("customer.subscription.updated", { id: "sub_1" })
    expect(fake.rows("stripe_subscriptions")).toMatchObject([{ status: "active" }])
  })
})

describe("payments", () => {
  it("add one row for a one-off, however often Stripe says so", async () => {
    fake.records.set(SESSION_PATH, session())
    await deliver("checkout.session.completed", { id: "cs_1" })
    await deliver("checkout.session.async_payment_succeeded", { id: "cs_1" })
    await deliver("checkout.session.completed", { id: "cs_1" })
    expect(fake.rows("stripe_payments")).toEqual([
      {
        id: "row_1",
        stripe_id: "cs_1",
        user_id: USER,
        amount: "19.99",
        currency: "gbp",
        kind: "one_off",
        price: PRICE,
        paid_at: new Date(1_800_000_100_000).toISOString(),
        imported: false,
      },
    ])
    const writes = fake.asked.filter((call) => call.url.pathname === "/rest/v1/stripe_payments")
    expect(writes.map((call) => call.method)).toEqual(["POST", "POST", "POST"])
    expect(writes[0]?.headers.get("prefer")).toContain("resolution=ignore-duplicates")
  })

  it("count a free one-off order", async () => {
    const free = { payment_status: "no_payment_required", amount_total: 0, payment_intent: null }
    fake.records.set(SESSION_PATH, session(free))
    await deliver("checkout.session.completed", { id: "cs_1" })
    expect(fake.rows("stripe_payments")).toMatchObject([{ amount: "0.00", kind: "one_off" }])
  })

  it.each([
    ["a subscription's checkout", { mode: "subscription", payment_intent: null }],
    ["a payment still on its way", { payment_status: "unpaid" }],
    ["an order already refunded", { payment_intent: { latest_charge: { refunded: true } } }],
  ])("add nothing for %s", async (_name, over) => {
    fake.records.set(SESSION_PATH, session(over))
    await deliver("checkout.session.completed", { id: "cs_1" })
    expect(fake.rows("stripe_checkout_sessions")).toHaveLength(1)
    expect(fake.rows("stripe_payments")).toEqual([])
  })

  it("add one row for a subscription invoice", async () => {
    fake.records.set("prices/price_1", stripePrice)
    fake.records.set("invoices/in_1", invoice())
    await deliver("invoice.paid", { id: "in_1" })
    await deliver("invoice.paid", { id: "in_1" })
    expect(fake.rows("stripe_payments")).toMatchObject([
      { stripe_id: "in_1", user_id: USER, amount: "9.00", kind: "subscription", price: PRICE },
    ])
    expect(fake.rows("stripe_payments")).toHaveLength(1)
  })

  it.each([
    ["Stripe no longer has", undefined],
    ["another project made", { id: "price_1", metadata: {} }],
  ])("are saved with no price when it is one %s", async (_name, price) => {
    if (price !== undefined) fake.records.set("prices/price_1", price)
    fake.records.set("invoices/in_1", invoice())
    await deliver("invoice.paid", { id: "in_1" })
    expect(fake.rows("stripe_payments")).toMatchObject([{ stripe_id: "in_1", price: null }])
  })

  it("never look a price up for an invoice that is not saved", async () => {
    fake.records.set("invoices/in_1", invoice({ amount_paid: 0 }))
    await deliver("invoice.paid", { id: "in_1" })
    expect(fake.stripeCalls()).toEqual(["GET invoices/in_1"])
  })

  it.each([
    ["a trial", { amount_paid: 0 }],
    ["an invoice that is not a subscription's", { parent: null }],
  ])("add nothing for %s", async (_name, over) => {
    fake.records.set("invoices/in_1", invoice(over))
    await deliver("invoice.paid", { id: "in_1" })
    expect(fake.rows("stripe_payments")).toEqual([])
  })
})

describe("refunds", () => {
  const refund = async (refunded: boolean): Promise<Row | undefined> => {
    fake.records.set("charges/ch_1", { id: "ch_1", payment_intent: "pi_1" })
    fake.records.set("checkout/sessions?payment_intent=pi_1", { data: [{ id: "cs_1" }] })
    fake.records.set(SESSION_PATH, session({ payment_intent: { latest_charge: { refunded } } }))
    await deliver("charge.refunded", { id: "ch_1", refunded: !refunded, payment_intent: "pi_forged" })
    return fake.rows("stripe_checkout_sessions")[0]
  }

  it("mark a one-off refunded when all of it was paid back", async () => {
    expect(await refund(true)).toMatchObject({ refunded: true })
    expect(fake.rows("stripe_payments")).toEqual([])
  })

  it("leave it alone after a part refund", async () => {
    expect(await refund(false)).toMatchObject({ refunded: false })
    expect(fake.rows("stripe_payments")).toEqual([])
  })
})

describe("chargebacks", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }))

  const taken = { amount: -1999, fee: 2000 }
  const givenBack = { amount: 1999, fee: 0 }
  const DISPUTES = "disputes?charge=ch_1&limit=100"

  /** What is saved when Stripe says this dispute moved this money. */
  const dispute = async (type: string, moves: Row[], earlier: Row[] = []): Promise<Row | undefined> => {
    const charge = { id: "ch_1", disputed: true, refunded: false }
    fake.records.set("disputes/du_1", { id: "du_1", payment_intent: "pi_1" })
    fake.records.set("checkout/sessions?payment_intent=pi_1", { data: [{ id: "cs_1" }] })
    fake.records.set(SESSION_PATH, session({ payment_intent: { latest_charge: charge } }))
    fake.records.set(DISPUTES, { data: [...earlier, { id: "du_1", balance_transactions: moves }] })
    // Two fetches in one millisecond cannot be told apart, and the second is then sent again.
    vi.setSystemTime(Date.now() + 1000)
    await deliver(type, { id: "du_1", payment_intent: "pi_forged" })
    return fake.rows("stripe_checkout_sessions")[0]
  }

  it.each(["charge.dispute.created", "charge.dispute.funds_withdrawn"])("%s marks the order disputed", async (type) => {
    expect(await dispute(type, [taken])).toMatchObject({ disputed: true, refunded: false })
    expect(fake.rows("stripe_payments")).toEqual([])
  })

  it.each(["charge.dispute.funds_reinstated", "charge.dispute.closed"])("%s clears it once the money is back", async (type) => {
    expect(await dispute("charge.dispute.created", [taken])).toMatchObject({ disputed: true })
    expect(await dispute(type, [givenBack, taken])).toMatchObject({ disputed: false })
  })

  it("leave the order alone while the bank is only asking", async () => {
    expect(await dispute("charge.dispute.created", [])).toMatchObject({ disputed: false })
  })

  it("keep it disputed when a second one is lost after the first was won", async () => {
    const won = { id: "du_0", balance_transactions: [taken, givenBack] }
    expect(await dispute("charge.dispute.closed", [taken], [won])).toMatchObject({ disputed: true })
  })

  it("are remembered when a later message about the order arrives", async () => {
    await dispute("charge.dispute.created", [taken])
    vi.setSystemTime(Date.now() + 1000)
    await deliver("checkout.session.completed", { id: "cs_1" })
    expect(fake.rows("stripe_checkout_sessions")).toMatchObject([{ disputed: true }])
    expect(fake.rows("stripe_payments")).toEqual([])
  })

  it("ask to be sent again when Stripe will not list them", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    fake.fail("GET /v1/disputes", 403, "no permission", 9)
    fake.records.set(SESSION_PATH, session({ payment_intent: { latest_charge: { id: "ch_1", disputed: true } } }))
    const res = await deliver("checkout.session.completed", { id: "cs_1" })
    expect(res.status).toBe(503)
    expect(fake.rows("stripe_checkout_sessions")).toEqual([])
  })

  it("cost an undisputed order nothing extra", async () => {
    fake.records.set(SESSION_PATH, session())
    await deliver("checkout.session.completed", { id: "cs_1" })
    expect(fake.stripeCalls()).toEqual(["GET checkout/sessions/cs_1"])
  })
})

describe("when something is down", () => {
  it.each([500, 503, 429])("answers 503 for a Stripe %s, so the message is sent again", async (status) => {
    fake.fail("/v1/", status, "busy")
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    const res = await deliver("customer.subscription.updated", { id: "sub_1" })
    expect(res.status).toBe(503)
    expect(log).toHaveBeenCalledWith("Stripe said: busy")
  })

  it("answers 503 without a key, and sends nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const res = await deliver("invoice.paid", { id: "in_1" }, { STRIPE_SECRET_KEY: undefined })
    expect(res.status).toBe(503)
    expect(fake.asked).toEqual([])
  })

  it("fails when the database does, so the message is sent again", async () => {
    fake.records.set("invoices/in_1", invoice())
    fake.fail("/rest/v1/stripe_payments", 500)
    await expect(deliver("invoice.paid", { id: "in_1" })).rejects.toThrow("The database API answered 500")
  })
})
