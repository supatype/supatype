import { afterEach, describe, expect, it, vi } from "vitest"
import { exchangeShopifyToken } from "../src/shopify"

const originalFetch = globalThis.fetch
const originalWindow = (globalThis as { window?: unknown }).window

function page(overrides: { shopify?: unknown; env?: unknown; origin?: string } = {}): void {
  vi.stubGlobal("window", {
    shopify: overrides.shopify,
    __SUPATYPE_ENV__: overrides.env,
    location: { origin: overrides.origin ?? "http://localhost:18473" },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  if (originalFetch === undefined) Reflect.deleteProperty(globalThis, "fetch")
  else vi.stubGlobal("fetch", originalFetch)
  if (originalWindow === undefined) Reflect.deleteProperty(globalThis, "window")
  else vi.stubGlobal("window", originalWindow)
})

describe("exchangeShopifyToken", () => {
  it("refuses to run without the App Bridge global, with a message that says to open it inside Shopify Admin", async () => {
    page()
    await expect(exchangeShopifyToken()).rejects.toThrow("Open this app inside Shopify Admin")
  })

  it("posts the App Bridge token and the integration name to the token exchange endpoint", async () => {
    page({
      shopify: { idToken: vi.fn(async () => "app-bridge-session-token") },
      env: { url: "https://app.example.com/", anonKey: "anon-key" },
    })
    const calls: Array<{ url: string; init: RequestInit | undefined }> = []
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init })
      return new Response(JSON.stringify({ access_token: "access", refresh_token: "refresh" }), { status: 200 })
    })

    await expect(exchangeShopifyToken()).resolves.toEqual({ accessToken: "access", refreshToken: "refresh" })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe("https://app.example.com/auth/v1/token?grant_type=token_exchange")
    expect(calls[0]?.init?.headers).toMatchObject({ "content-type": "application/json", apikey: "anon-key" })
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ integration: "shopify", subject_token: "app-bridge-session-token" })
  })

  it("reports a refused exchange with the status", async () => {
    page({ shopify: { idToken: async () => "token" }, env: { anonKey: "anon-key" } })
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 400 }))
    await expect(exchangeShopifyToken()).rejects.toThrow("Shopify sign-in was refused (400)")
  })

  it("rejects an answer that is missing one of the session tokens", async () => {
    page({ shopify: { idToken: async () => "token" }, env: { anonKey: "anon-key" } })
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ access_token: "only" }), { status: 200 }))
    await expect(exchangeShopifyToken()).rejects.toThrow("carried no access token")
  })
})
