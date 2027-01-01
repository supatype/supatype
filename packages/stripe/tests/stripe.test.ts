import { beforeEach, describe, expect, it, vi } from "vitest"
import { TIMEOUT_MS } from "../src/shared/net.js"
import { idempotencyKey, NOT_CONNECTED, stripeGet, stripePost } from "../src/shared/stripe.js"
import { context, KEY, start, type Fake } from "./fake.js"

let fake: Fake
beforeEach(() => {
  fake = start()
})

const askedHost = async (base: string): Promise<string | undefined> => {
  await stripeGet(context({ STRIPE_API_BASE: base }).env, "prices/price_1")
  return fake.calls.at(-1)?.url.origin
}

describe("the Stripe client", () => {
  it("sends nothing at all without a key", async () => {
    const answer = await stripePost(context({ STRIPE_SECRET_KEY: undefined }).env, "products", { name: "x" })
    expect(answer).toEqual({ ok: false, status: 0, reason: NOT_CONNECTED })
    expect(fake.calls).toEqual([])
  })

  it.each(["http://localhost:18777", "http://127.0.0.1:18777", "http://stripe-mock:8080"])(
    "lets a test point it at %s",
    async (base) => {
      expect(await askedHost(base)).toBe(base)
    },
  )

  it.each([
    "http://evil.com",
    "https://evil.com",
    "http://localhost@evil.com",
    "http://127.0.0.1.evil.com",
    "http://[2606:4700::1111]",
    "ftp://localhost",
    "not a url",
  ])("ignores %s, so the key cannot be sent elsewhere", async (base) => {
    expect(await askedHost(base)).toBe("https://api.stripe.com")
  })

  it("pins the API version and gives up after a timeout", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout")
    await stripeGet(context().env, "prices/price_1")
    expect(fake.calls[0]?.headers.get("stripe-version")).toBe("2025-09-30.clover")
    expect(timeout).toHaveBeenCalledWith(TIMEOUT_MS)
    expect(fake.calls[0]?.signal).toBeInstanceOf(AbortSignal)
  })

  it("never repeats the key in what it says went wrong", async () => {
    fake.fail("/v1/", 401, `Invalid API Key provided: ${KEY} or sk_live_abc***xyz`)
    const answer = await stripeGet(context().env, "prices/price_1")
    expect(answer).toEqual({ ok: false, status: 401, reason: "Stripe said: Invalid API Key provided: *** or ***" })
  })

  it("does not pass on the text of a network failure", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error(`could not connect with ${KEY}`)
    })
    const answer = await stripeGet(context().env, "prices/price_1")
    expect(answer).toEqual({ ok: false, status: 0, reason: "Stripe could not be reached" })
  })

  it("waits and tries again when a second click meets the first", async () => {
    fake.fail("/v1/customers", 409, "idempotency_key_in_use")
    const answer = await stripePost(context().env, "customers", {}, "customer-1")
    expect(answer.ok).toBe(true)
    expect(fake.stripeCalls()).toEqual(["POST customers", "POST customers"])
  })

  it("makes a different idempotency key for different values", async () => {
    const one = await idempotencyKey("price", { unit_amount: "1" })
    expect(await idempotencyKey("price", { unit_amount: "1" })).toBe(one)
    expect(await idempotencyKey("price", { unit_amount: "2" })).not.toBe(one)
    expect(one.length).toBeLessThanOrEqual(255)
  })
})
