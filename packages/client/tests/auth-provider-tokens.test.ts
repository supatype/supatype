import { describe, it, expect, vi, beforeEach } from "vitest"
import { AuthClient } from "../src/auth.js"
import type { AuthStorage } from "../src/types.js"
import { fetchReturning } from "./support/fetch-mock.js"
import { liveAccessToken } from "./support/jwt.js"

// A sign-in through an OAuth provider (Spotify, GitHub, ...) comes back with that provider's own
// tokens next to the session's. The auth server hands them over once and never stores them, so the
// session is the only place an app can read them from.

const SUPATYPE_URL = "http://localhost:9999"
const HEADERS = { apikey: "test-anon-key", "Content-Type": "application/json" }

const RAW_USER = {
  id: "user-1",
  email: "test@example.com",
  created_at: "2024-01-01T00:00:00Z",
  updated_at: "2024-01-01T00:00:00Z",
  app_metadata: { provider: "spotify" },
  user_metadata: {},
  role: "authenticated",
}

const TOKEN_RESPONSE = {
  access_token: "access-token-123",
  refresh_token: "refresh-token-abc",
  token_type: "bearer",
  expires_in: 3600,
  user: RAW_USER,
}

function memoryStorage(initial: Record<string, string> = {}): AuthStorage {
  const store = new Map(Object.entries(initial))
  return {
    getItem: async (key) => store.get(key) ?? null,
    setItem: async (key, value) => {
      store.set(key, value)
    },
    removeItem: async (key) => {
      store.delete(key)
    },
  }
}

async function pkceClient(): Promise<AuthClient> {
  const client = new AuthClient(SUPATYPE_URL, HEADERS, { storage: memoryStorage() })
  await client.whenReady()
  await client.signInWithOAuth({ provider: "spotify", options: { flowType: "pkce" } })
  return client
}

async function signedInWithSpotify(): Promise<AuthClient> {
  const client = await pkceClient()
  vi.stubGlobal(
    "fetch",
    fetchReturning({ ...TOKEN_RESPONSE, provider_token: "spotify-access", provider_refresh_token: "spotify-refresh" }, 200),
  )
  await client.getSessionFromUrl("https://app.example/callback?code=returned-code")
  return client
}

describe("the provider's tokens after an OAuth sign-in", () => {
  beforeEach(() => vi.restoreAllMocks())

  it("are on the session a PKCE code exchange returns", async () => {
    const client = await pkceClient()
    vi.stubGlobal(
      "fetch",
      fetchReturning({ ...TOKEN_RESPONSE, provider_token: "spotify-access", provider_refresh_token: "spotify-refresh" }, 200),
    )

    const { data, error } = await client.getSessionFromUrl("https://app.example/callback?code=returned-code")

    expect(error).toBeNull()
    expect(data.session?.providerToken).toBe("spotify-access")
    expect(data.session?.providerRefreshToken).toBe("spotify-refresh")
  })

  it("are on the session an implicit redirect's fragment carries", async () => {
    const client = new AuthClient(SUPATYPE_URL, HEADERS)
    vi.stubGlobal("fetch", fetchReturning(RAW_USER, 200))
    const accessToken = liveAccessToken()

    const { data, error } = await client.getSessionFromUrl(
      `https://app.example/#access_token=${accessToken}&refresh_token=rt-1&provider_token=spotify-access&provider_refresh_token=spotify-refresh`,
    )

    expect(error).toBeNull()
    expect(data.session?.providerToken).toBe("spotify-access")
    expect(data.session?.providerRefreshToken).toBe("spotify-refresh")
  })

  it("leave both fields off when the provider gave none, as a password sign-in", async () => {
    const client = await pkceClient()
    vi.stubGlobal("fetch", fetchReturning(TOKEN_RESPONSE, 200))

    const { data } = await client.getSessionFromUrl("https://app.example/callback?code=returned-code")

    expect(data.session).not.toBeNull()
    expect(data.session).not.toHaveProperty("providerToken")
    expect(data.session).not.toHaveProperty("providerRefreshToken")
  })

  it("stay on the session through a token refresh, which never resends them", async () => {
    const client = await signedInWithSpotify()
    vi.stubGlobal("fetch", fetchReturning({ ...TOKEN_RESPONSE, refresh_token: "refresh-token-next" }, 200))

    const { data, error } = await client.refreshSession()

    expect(error).toBeNull()
    expect(data.session?.refreshToken).toBe("refresh-token-next")
    expect(data.session?.providerToken).toBe("spotify-access")
    expect(data.session?.providerRefreshToken).toBe("spotify-refresh")
  })

  it("stay on the session through an MFA step-up", async () => {
    const client = await signedInWithSpotify()
    vi.stubGlobal("fetch", fetchReturning(TOKEN_RESPONSE, 200))

    const { data, error } = await client.mfa.verify({ factorId: "f-1", challengeId: "c-1", code: "123456" })

    expect(error).toBeNull()
    expect(data.session?.providerToken).toBe("spotify-access")
    expect(data.session?.providerRefreshToken).toBe("spotify-refresh")
  })

  it("do not carry over to a different sign-in", async () => {
    const client = await signedInWithSpotify()
    vi.stubGlobal("fetch", fetchReturning(TOKEN_RESPONSE, 200))

    const { data } = await client.signInWithPassword({ email: "test@example.com", password: "pass" })

    expect(data.session).not.toBeNull()
    expect(data.session).not.toHaveProperty("providerToken")
    expect(data.session).not.toHaveProperty("providerRefreshToken")
  })

  it("survive a reload, read back from the stored session", async () => {
    const stored = {
      accessToken: liveAccessToken(),
      refreshToken: "rt-1",
      tokenType: "bearer",
      expiresIn: 3600,
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      providerToken: "spotify-access",
      providerRefreshToken: "spotify-refresh",
      user: RAW_USER,
    }
    const client = new AuthClient(SUPATYPE_URL, HEADERS, {
      storage: memoryStorage({ "supatype.auth.session": JSON.stringify(stored) }),
    })
    await client.whenReady()

    const { data } = await client.getSession()

    expect(data.session?.providerToken).toBe("spotify-access")
    expect(data.session?.providerRefreshToken).toBe("spotify-refresh")
  })
})
