import { describe, expect, it, vi } from "vitest"
import { loadSignInMethods, signInMethodsFrom } from "../src/signInMethods.js"

/** What the project's `/auth/v1/settings` says a visitor can sign in with. */

describe("signInMethodsFrom", () => {
  it("offers password and a magic link when email is on, and each provider that is on", () => {
    const methods = signInMethodsFrom({
      external: { email: true, github: true, google: false, phone: true, anonymous_users: true, linkedin_oidc: true },
    })
    expect(methods).toEqual({ password: true, magicLink: true, providers: ["github", "linkedin_oidc"] })
  })

  it("offers neither password nor magic link when email is off", () => {
    expect(signInMethodsFrom({ external: { email: false, github: true } })).toEqual({
      password: false,
      magicLink: false,
      providers: ["github"],
    })
  })

  it("does not offer sign-up-only or non-browser methods as buttons", () => {
    const { providers } = signInMethodsFrom({ external: { email: true, phone: true, anonymous_users: true } })
    expect(providers).toEqual([])
  })

  it("offers password only when the settings cannot be read", () => {
    for (const settings of [null, undefined, "x", [], {}, { external: "x" }]) {
      expect(signInMethodsFrom(settings)).toEqual({ password: true, magicLink: false, providers: [] })
    }
  })
})

describe("loadSignInMethods", () => {
  it("asks the project's own settings route, on the page's origin", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ external: { email: true, github: true } }), { status: 200 }))
    const methods = await loadSignInMethods("https://app.example", fetcher)
    expect(fetcher).toHaveBeenCalledWith("https://app.example/auth/v1/settings", expect.objectContaining({ credentials: "same-origin" }))
    expect(methods.providers).toEqual(["github"])
  })

  it("offers password only when the settings are refused or the request fails", async () => {
    const refused = vi.fn(async () => new Response("{}", { status: 500 }))
    expect((await loadSignInMethods("https://app.example", refused)).password).toBe(true)
    const down = vi.fn(async () => {
      throw new TypeError("network down")
    })
    expect(await loadSignInMethods("https://app.example", down)).toEqual({ password: true, magicLink: false, providers: [] })
  })
})
