/**
 * A refresh that does not reach a decision keeps the session and is tried again; only a refusal
 * from the auth server signs out.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { AuthClient } from "../src/auth.js"
import type { AuthStorage, Session } from "../src/types.js"

const AUTH_URL = "http://localhost:18473/auth/v1"
const HEADERS = { apikey: "anon" }
const NOW = new Date("2026-01-01T00:00:00Z")

const user = {
  id: "user-1",
  email: "a@b.com",
  role: "authenticated",
  appMetadata: {},
  userMetadata: {},
  createdAt: "2024-01-01T00:00:00Z",
  updatedAt: "2024-01-01T00:00:00Z",
}

const seconds = (): number => Math.floor(Date.now() / 1000)

const sessionExpiringIn = (ttl: number, name = "1"): Session => ({
  accessToken: `access-${name}`,
  refreshToken: `refresh-${name}`,
  tokenType: "bearer",
  expiresIn: 3600,
  expiresAt: seconds() + ttl,
  user,
})

const tokens = (name: string, ttl = 3600): Response =>
  new Response(
    JSON.stringify({
      access_token: `access-${name}`,
      refresh_token: `refresh-${name}`,
      expires_in: ttl,
      expires_at: seconds() + ttl,
      user,
    }),
  )

const status = (code: number, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify({ error_code: `http_${code}`, msg: `HTTP ${code}` }), { status: code, headers })

const offline = (): Promise<Response> => Promise.reject(new TypeError("fetch failed"))

function sharedStorage(initial?: Session): AuthStorage & { stored: () => string } {
  const items = new Map<string, string>()
  if (initial !== undefined) items.set("supatype.auth.session", JSON.stringify(initial))
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    stored: () => [...items.values()].join(),
  }
}

/** One lock per name, as `navigator.locks` gives the tabs of one origin. Node 22 has none. */
function fakeLocks(): { request: <T>(name: string, work: () => Promise<T>) => Promise<T> } {
  const tails = new Map<string, Promise<unknown>>()
  return {
    request: <T>(name: string, work: () => Promise<T>): Promise<T> => {
      const run = (tails.get(name) ?? Promise.resolve()).then(work, work)
      tails.set(name, run.catch(() => undefined))
      return run
    },
  }
}

let send: ReturnType<typeof vi.fn<typeof fetch>>

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  send = vi.fn<typeof fetch>(offline)
  vi.stubGlobal("fetch", send)
  vi.stubGlobal("navigator", { locks: fakeLocks() })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** A client holding `session`, with every auth event it announced. */
async function clientWith(session: Session, autoRefreshToken = false) {
  const storage = sharedStorage(session)
  const client = new AuthClient(AUTH_URL, HEADERS, { storage, autoRefreshToken })
  await client.whenReady()
  const events: string[] = []
  client.onAuthStateChange((event) => events.push(event))
  return { client, storage, events }
}

const held = async (client: AuthClient): Promise<string | undefined> =>
  (await client.getSession()).data.session?.accessToken

const passes: Array<[string, () => Promise<Response>]> = [
  ["a network error", offline],
  ["a timeout", () => Promise.reject(new DOMException("aborted", "AbortError"))],
  ["429", async () => status(429)],
  ["408", async () => status(408)],
  ["409", async () => status(409)],
  ["500", async () => status(500)],
  ["503", async () => status(503)],
  ["a page that is not JSON", async () => new Response("<html>sign in to the wifi</html>")],
]

describe("a refresh that fails without a refusal", () => {
  it.each(passes)("keeps the session after %s", async (_name, answer) => {
    const { client, storage, events } = await clientWith(sessionExpiringIn(30))
    send.mockImplementation(answer)

    const { data, error } = await client.refreshSession()

    expect(data.session).toBeNull()
    expect(error).not.toBeNull()
    expect(events).not.toContain("SIGNED_OUT")
    expect(storage.stored()).toContain("refresh-1")
    expect(await held(client)).toBe("access-1")
  })

  it.each([400, 401, 403, 404, 422])("signs out on %i", async (code) => {
    const { client, storage, events } = await clientWith(sessionExpiringIn(30))
    send.mockImplementation(async () => status(code))

    await client.refreshSession()

    expect(events).toContain("SIGNED_OUT")
    expect(storage.stored()).toBe("")
  })
})

describe("an expired session while offline", () => {
  it("comes back from getSession with the error that says it is not good", async () => {
    const { client } = await clientWith(sessionExpiringIn(-60))

    const { data, error } = await client.getSession()

    expect(data.session?.accessToken).toBe("access-1")
    expect(error?.message).toContain("fetch failed")
  })

  it("does not ask again on every request while it waits", async () => {
    const { client } = await clientWith(sessionExpiringIn(-60))

    for (let i = 0; i < 5; i++) await client.ensureValidSession()

    expect(send).toHaveBeenCalledTimes(1)
  })

  it("asks again once the wait is over, and has no error once it succeeds", async () => {
    const { client, events } = await clientWith(sessionExpiringIn(-60))
    await client.ensureValidSession()
    send.mockImplementation(async () => tokens("2"))
    await vi.advanceTimersByTimeAsync(1_000)

    const { data, error } = await client.getSession()

    expect(data.session?.accessToken).toBe("access-2")
    expect(error).toBeNull()
    expect(events).toContain("TOKEN_REFRESHED")
  })

  it("waits as long as a 429 asks", async () => {
    send.mockImplementation(async () => status(429, { "Retry-After": "120" }))
    const { client } = await clientWith(sessionExpiringIn(-60))
    await client.ensureValidSession()

    await vi.advanceTimersByTimeAsync(119_000)
    await client.ensureValidSession()
    expect(send).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1_000)
    await client.ensureValidSession()
    expect(send).toHaveBeenCalledTimes(2)
  })
})

describe("the refresh timer", () => {
  it("refreshes about a minute before the token expires", async () => {
    send.mockImplementation(async () => tokens("2"))
    const { client } = await clientWith(sessionExpiringIn(3600), true)

    await vi.advanceTimersByTimeAsync(3_541_000)

    expect(send).toHaveBeenCalledTimes(1)
    expect(await held(client)).toBe("access-2")
  })

  it("tries again by itself, waiting longer each time, up to half a minute", async () => {
    const at: number[] = []
    send.mockImplementation(() => {
      at.push(Math.round((Date.now() - NOW.getTime()) / 1000))
      return offline()
    })
    await clientWith(sessionExpiringIn(-60), true)

    await vi.advanceTimersByTimeAsync(121_000)

    expect(at).toEqual([0, 1, 3, 7, 15, 31, 61, 91, 121])
  })

  it("stops once signed out", async () => {
    const { client } = await clientWith(sessionExpiringIn(-60), true)
    await vi.advanceTimersByTimeAsync(0)
    await client.signOut({ scope: "local" })
    send.mockClear()

    await vi.advanceTimersByTimeAsync(120_000)

    expect(send).not.toHaveBeenCalled()
  })
})

describe("callers at once", () => {
  it("send one request for any number of refreshSession calls", async () => {
    const { client } = await clientWith(sessionExpiringIn(30))
    send.mockImplementation(async () => tokens("2"))

    const answers = await Promise.all([client.refreshSession(), client.refreshSession(), client.refreshSession()])

    expect(send).toHaveBeenCalledTimes(1)
    expect(answers.map((a) => a.data.session?.accessToken)).toEqual(["access-2", "access-2", "access-2"])
  })

  it("send one request for two tabs that find the same session expired", async () => {
    const storage = sharedStorage(sessionExpiringIn(-60))
    send.mockImplementation(async () => tokens("2"))
    const tab = (): AuthClient => new AuthClient(AUTH_URL, HEADERS, { storage, autoRefreshToken: false })
    const tabs = [tab(), tab()]

    const seen = await Promise.all(tabs.map(held))

    expect(send).toHaveBeenCalledTimes(1)
    expect(seen).toEqual(["access-2", "access-2"])
  })

  it("uses the newer refresh token another tab stored, even once that one has expired too", async () => {
    const storage = sharedStorage(sessionExpiringIn(-60))
    const client = new AuthClient(AUTH_URL, HEADERS, { storage, autoRefreshToken: false })
    await client.whenReady()
    storage.setItem("supatype.auth.session", JSON.stringify(sessionExpiringIn(-30, "9")))
    await vi.advanceTimersByTimeAsync(1_000)
    send.mockImplementation(async () => tokens("10"))

    await client.getSession()

    expect(String(send.mock.calls.at(-1)?.[1]?.body)).toContain("refresh-9")
  })
})

describe("starting with a stored session the server refuses", () => {
  it("does not announce it as signed in", async () => {
    send.mockImplementation(async () => status(400))
    const storage = sharedStorage(sessionExpiringIn(-60))
    const client = new AuthClient(AUTH_URL, HEADERS, { storage, autoRefreshToken: false })
    const events: string[] = []
    client.onAuthStateChange((event) => events.push(event))

    await client.whenReady()

    expect(events.filter((e) => e === "SIGNED_IN")).toEqual([])
  })
})
