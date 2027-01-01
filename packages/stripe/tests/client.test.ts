import { createClient } from "@supatype/client"
import { describe, expect, it, vi } from "vitest"
import "../src/client.js"

const client = (answer: unknown, status = 200) => {
  const sent: { url: string; body: string }[] = []
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    sent.push({ url, body: String(init?.body) })
    return Response.json(answer, { status })
  })
  return { sent, supatype: createClient({ url: "http://api", anonKey: "anon" }) }
}

describe("supatype.stripe", () => {
  it("calls the checkout function and returns its page", async () => {
    const { sent, supatype } = client({ id: "cs_1", url: "https://stripe.test/cs_1", extra: 1 })
    const result = await supatype.stripe.checkout({ price: "p", quantity: 2, successPath: "/thanks" })
    expect(result).toEqual({ data: { id: "cs_1", url: "https://stripe.test/cs_1" }, error: null })
    const body = '{"price":"p","quantity":2,"successPath":"/thanks"}'
    expect(sent).toEqual([{ url: "http://api/functions/v1/stripe-checkout", body }])
  })

  it("calls the portal function, with or without options", async () => {
    const { sent, supatype } = client({ url: "https://stripe.test/bps_1" })
    expect((await supatype.stripe.portal()).data).toEqual({ url: "https://stripe.test/bps_1" })
    expect(sent[0]).toEqual({ url: "http://api/functions/v1/stripe-portal", body: "{}" })
  })

  it("hands back the function's refusal", async () => {
    const { supatype } = client({ message: "Sign in first" }, 401)
    const result = await supatype.stripe.portal()
    expect(result).toMatchObject({ data: null, error: { message: "Sign in first", status: 401 } })
  })

  it.each([null, {}, { url: 7 }, "ok"])("does not pass off %j as a page", async (answer) => {
    const { supatype } = client(answer)
    const result = await supatype.stripe.portal()
    expect(result.data).toBeNull()
    expect(result.error?.message).toContain("shape")
  })

  it("takes no amount", () => {
    const { supatype } = client({})
    // @ts-expect-error the browser never names an amount
    void (() => supatype.stripe.checkout({ price: "p", amount: 1 }))
    expect(supatype.stripe).toBeDefined()
  })
})
