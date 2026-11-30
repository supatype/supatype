import { describe, expect, it, vi } from "vitest"
import { consentConfigUrl, loadConsentConfig, NO_ANON_KEY } from "../src/consentConfig.js"

/**
 * What the page learns from the auth server's gateway before it draws anything: the app's name.
 * The page's own address is all it is given, so the config lives beside it.
 */

const page = { pathname: "/auth/v1/oauth/consent", host: "tasks.example.com" }

function answer(body: unknown, status = 200): typeof fetch {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }))
}

describe("consentConfigUrl", () => {
  it("is /config under the page's address, with or without a trailing slash", () => {
    expect(consentConfigUrl("/auth/v1/oauth/consent")).toBe("/auth/v1/oauth/consent/config")
    expect(consentConfigUrl("/auth/v1/oauth/consent/")).toBe("/auth/v1/oauth/consent/config")
  })
})

describe("loadConsentConfig", () => {
  it("reads the app's name from the config", async () => {
    const fetcher = answer({ app: { name: "Acme Tasks" } })
    const config = await loadConsentConfig(page, fetcher)
    expect(config.appName).toBe("Acme Tasks")
    expect(fetcher).toHaveBeenCalledWith("/auth/v1/oauth/consent/config", expect.objectContaining({ credentials: "same-origin" }))
  })

  it("falls back to the host when the name is blank, missing or not a string", async () => {
    for (const body of [{ app: { name: "  " } }, { app: {} }, {}, { app: { name: 7 } }, [], "x"]) {
      expect((await loadConsentConfig(page, answer(body))).appName).toBe("tasks.example.com")
    }
  })

  it("falls back to the host when the config is refused or cannot be reached", async () => {
    expect((await loadConsentConfig(page, answer({}, 404))).appName).toBe("tasks.example.com")
    const down = vi.fn(async () => {
      throw new TypeError("network down")
    })
    expect((await loadConsentConfig(page, down)).appName).toBe("tasks.example.com")
  })
})

describe("NO_ANON_KEY", () => {
  it("is a plain word, not a credential", () => {
    expect(NO_ANON_KEY).not.toMatch(/\./)
  })
})
