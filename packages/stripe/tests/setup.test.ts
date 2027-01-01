import { beforeEach, describe, expect, it } from "vitest"
import stripeSetup from "../src/hooks/stripe-setup.js"
import { record } from "../src/shared/values.js"
import { context, post, start, type Fake } from "./fake.js"

const KEY = "rk_test_abcdef1234"
const URL = "https://shop.test/events/v1/stripe"

let fake: Fake
beforeEach(() => {
  fake = start()
  for (const path of ["subscriptions", "invoices", "payment_intents", "charges", "disputes", "events", "webhook_endpoints"]) fake.lists[path] = []
})

const call = (body: object): Promise<Response> => stripeSetup(post(body, null), context())
const connect = (over: object = {}): Promise<Response> =>
  call({ action: "connect", key: KEY, eventsUrl: URL, events: ["invoice.paid", "charge.refunded"], ...over })

describe("connecting", () => {
  it("tries the pasted key and makes the address Stripe sends messages to", async () => {
    const res = await connect()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      patch: {
        details: {
          badge: "test",
          facts: [{ label: "Key", value: "ends in 1234" }],
          notices: ["This is a test key, so no real money moves."],
        },
        state: { endpoint: expect.stringMatching(/^we_/) as unknown },
      },
    })
    expect(fake.sent("webhook_endpoints")).toEqual({
      url: URL,
      api_version: "2025-09-30.clover",
      description: "Supatype",
      "enabled_events[0]": "invoice.paid",
      "enabled_events[1]": "charge.refunded",
    })
    for (const made of fake.asked) expect(made.headers.get("authorization")).toBe(`Bearer ${KEY}`)
  })

  it("makes nothing while it tries the key", async () => {
    await connect({ eventsUrl: undefined })
    const writes = fake.asked.filter((made) => made.method === "POST")
    expect(writes).toHaveLength(8)
    for (const write of writes) expect(write.form).toEqual({ supatype_check: "1" })
  })

  it.each([
    ["sk_live_abc", "can do anything"],
    ["pk_test_abc", "publishable"],
    ["hello", "starts with rk_test_ or rk_live_"],
    ["rk_test_abc def", "starts with rk_test_ or rk_live_"],
    ["", "starts with rk_test_ or rk_live_"],
  ])("refuses %j without sending it anywhere", async (key, said) => {
    const res = await connect({ key })
    expect(res.status).toBe(422)
    expect(record(await res.json())["message"]).toContain(said)
    expect(fake.calls).toEqual([])
  })

  it("names the permissions that are missing, and makes no address", async () => {
    fake.fail("POST /v1/prices", 403)
    fake.fail("GET /v1/disputes", 403)
    const res = await connect()
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ message: "This key is missing permissions: Prices (Write), Disputes (Read)" })
    expect(fake.sent("webhook_endpoints")).toEqual({ supatype_check: "1" })
  })

  it("says so when Stripe does not know the key, and when Stripe cannot be asked", async () => {
    fake.fail("/v1/", 401, "Invalid API Key", 14)
    const unknown = await connect()
    expect([unknown.status, await unknown.json()]).toEqual([422, { message: "Stripe does not recognise this key" }])
    fake.fail("GET /v1/events", 500)
    expect((await connect()).status).toBe(503)
  })

  it("keeps the secret of a person's own listener when Stripe cannot reach the project", async () => {
    const res = await connect({ eventsUrl: undefined, eventSecret: "whsec_abc" })
    expect(await res.json()).toMatchObject({ patch: { eventSecret: "whsec_abc", state: {}, details: { notices: [expect.stringContaining("test key")] } } })
    expect((await connect({ eventsUrl: undefined, eventSecret: "nope" })).status).toBe(422)
  })

  it("marks a live key as live", async () => {
    const res = await connect({ key: "rk_live_abcd", eventsUrl: undefined })
    expect(await res.json()).toMatchObject({ patch: { details: { badge: "live", notices: [], beforeLeaving: expect.stringContaining("another Stripe account") as unknown } } })
  })

  it("takes only a test key on a staging or preview copy, and asks Stripe nothing about a live one", async () => {
    const res = await connect({ key: "rk_live_abcd", nonProduction: true })
    expect(res.status).toBe(422)
    expect(record(await res.json())["message"]).toContain("only a test key")
    expect(fake.calls).toEqual([])
    expect((await connect({ nonProduction: true })).status).toBe(200)
  })

  const OTHER = { id: "we_2", url: "https://other.test/events/v1/stripe" }

  it.each([[URL], [undefined]])("refuses a live key whose account another project uses, with its own address %s", async (eventsUrl) => {
    fake.lists["webhook_endpoints"] = [{ id: "we_1", url: URL }, OTHER].slice(eventsUrl === undefined ? 1 : 0)
    const res = await connect({ key: "rk_live_abcd", eventsUrl })
    expect(res.status).toBe(422)
    expect(record(await res.json())["message"]).toContain("the Supatype project at other.test")
    expect(fake.sent("webhook_endpoints")).toEqual({ supatype_check: "1" })
  })

  it("only warns about it for a test key", async () => {
    fake.lists["webhook_endpoints"] = [OTHER]
    const res = await connect()
    expect(await res.json()).toMatchObject({
      patch: { details: { badge: "test", notices: [expect.stringContaining("test key"), expect.stringContaining("other.test")] } },
    })
  })

  it("takes a live key again for the same project, whatever else listens to the account", async () => {
    fake.lists["webhook_endpoints"] = [{ id: "we_1", url: URL }, { id: "we_3", url: "https://crm.test/stripe" }, { id: "we_4" }]
    expect((await connect({ key: "rk_live_abcd" })).status).toBe(200)
  })

  it("does not take a live key when it cannot tell who else uses the account", async () => {
    fake.fail("GET /v1/webhook_endpoints", 500)
    expect((await connect({ key: "rk_live_abcd" })).status).toBe(503)
  })
})

describe("disconnecting", () => {
  const disconnect = (state: object): Promise<Response> => call({ action: "disconnect", key: KEY, state })

  it("deletes the address with the key being taken away, and copes when it has gone", async () => {
    fake.records.set("webhook_endpoints/we_1", { id: "we_1" })
    expect((await disconnect({ endpoint: "we_1" })).status).toBe(200)
    expect(fake.stripeCalls()).toEqual(["DELETE webhook_endpoints/we_1"])
    expect(fake.asked[0]?.headers.get("authorization")).toBe(`Bearer ${KEY}`)
    expect((await disconnect({ endpoint: "we_1" })).status).toBe(200)
  })

  it("says so when Stripe will not, and has nothing to do without an address", async () => {
    fake.fail("DELETE", 401, "Expired API Key")
    expect((await disconnect({ endpoint: "we_1" })).status).toBe(422)
    fake.calls = []
    expect((await disconnect({})).status).toBe(200)
    expect(fake.calls).toEqual([])
  })
})

it("refuses any other request", async () => {
  expect((await call({ key: KEY })).status).toBe(400)
})
