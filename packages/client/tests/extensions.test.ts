import { describe, expect, it, vi } from "vitest"
import { createClient, registerClientExtension } from "../src/index.js"

declare module "../src/extensions.js" {
  interface SupatypeExtensions {
    shop: { buy(id: string): Promise<unknown> }
  }
}

const options = { url: "http://localhost:1", anonKey: "anon" }

describe("registerClientExtension", () => {
  it("adds its methods to clients made afterwards, and makes them once, when first used", async () => {
    const make = vi.fn((client: Parameters<Parameters<typeof registerClientExtension>[1]>[0]) => ({
      buy: (id: string) => client.functions.invoke("buy", { body: { id } }),
    }))
    const before = createClient(options)
    registerClientExtension("shop", make)
    const client = createClient(options)
    expect("shop" in before).toBe(false)
    expect(make).not.toHaveBeenCalled()

    const invoke = vi.spyOn(client.functions, "invoke").mockResolvedValue({ data: 1, error: null })
    await client.shop.buy("p1")
    await client.shop.buy("p2")
    expect(invoke).toHaveBeenCalledWith("buy", { body: { id: "p1" } })
    expect(make).toHaveBeenCalledOnce()
  })
})
