/**
 * The ways a kept and retried refresh can go wrong: a lock or a body that never ends, a delay no
 * timer can hold, another tab's sign-out or sign-in, and a clock that is wrong.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { AuthClient } from "../src/auth.js"
import { fetchWithRetry } from "../src/fetch-with-retry.js"
import type { AuthStorage } from "../src/types.js"
import {
  AUTH_URL,
  HEADERS,
  STORAGE_KEY,
  fakeLocks,
  offline,
  seconds,
  sessionExpiringIn,
  sharedStorage,
  tokens,
} from "./support/refresh.js"
import { fakeJwt } from "./support/jwt.js"

const DAYS = 24 * 3600

let send: ReturnType<typeof vi.fn<typeof fetch>>

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") })
  vi.spyOn(Math, "random").mockReturnValue(0)
  send = vi.fn<typeof fetch>(offline)
  vi.stubGlobal("fetch", send)
  vi.stubGlobal("navigator", { locks: fakeLocks() })
  vi.stubGlobal("document", { cookie: "" })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

type Options = ConstructorParameters<typeof AuthClient>[2]

const clientFor = (storage: AuthStorage, options: Options = {}): AuthClient =>
  new AuthClient(AUTH_URL, HEADERS, { storage, autoRefreshToken: false, ...options })

async function started(storage: AuthStorage, options: Options = {}) {
  const client = clientFor(storage, options)
  await client.whenReady()
  return client
}

/** Holds the next request: `sent` resolves when it goes out, `release` answers it. */
function heldBack(respond: () => Response) {
  let release = (): void => {}
  let arrived = (): void => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  const sent = new Promise<void>((resolve) => (arrived = resolve))
  send.mockImplementationOnce(async () => {
    arrived()
    await gate
    return respond()
  })
  return { sent, release }
}

/** Whether `work` has settled once `ms` have passed. */
async function settledWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let done = false
  void work.then(
    () => (done = true),
    () => (done = true),
  )
  await vi.advanceTimersByTimeAsync(ms)
  return done
}

const signedOut = (): Response => new Response(null, { status: 204 })
const userOf = (storage: { stored: () => string }): string | undefined =>
  /"user":\{"id":"([^"]+)"/.exec(storage.stored())?.[1]

describe("the tab lock", () => {
  type LockRequest = (name: string, options: { signal: AbortSignal }) => Promise<never>
  const request = vi.fn<LockRequest>(() => new Promise<never>(() => {}))

  beforeEach(() => {
    request.mockClear()
    vi.stubGlobal("navigator", { locks: { request } })
    send.mockImplementation(async () => tokens("2"))
  })

  it("is not taken outside a browser, where one stuck refresh would hold up every user", async () => {
    vi.stubGlobal("document", undefined)
    const client = await started(sharedStorage(sessionExpiringIn(-60)))

    const work = client.getSession()

    expect(await settledWithin(work, 0)).toBe(true)
    expect(request).not.toHaveBeenCalled()
  })

  it("is not taken for a session that is not persisted", async () => {
    const client = new AuthClient(AUTH_URL, HEADERS, {
      initialSession: sessionExpiringIn(-60),
      persistSession: false,
      autoRefreshToken: false,
    })

    await client.getSession()

    expect(request).not.toHaveBeenCalled()
  })

  it("is given up on after a while, and the refresh goes without it", async () => {
    request.mockImplementation(
      (_name, options) =>
        new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason))),
    )
    // Not awaited to its start, which waits for this very refresh.
    const client = clientFor(sharedStorage(sessionExpiringIn(-60)))

    expect(await settledWithin(client.getSession(), 15_000)).toBe(true)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it("that the browser refuses does not fail getSession", async () => {
    request.mockImplementation(() => Promise.reject(new DOMException("denied", "SecurityError")))
    const client = await started(sharedStorage(sessionExpiringIn(-60)))

    const { data } = await client.getSession()

    expect(data.session?.accessToken).toBe("access-2")
  })
})

describe("an answer whose body never ends", () => {
  it("is given up on, and the lock with it", async () => {
    send.mockImplementation(async () => new Response(new ReadableStream({ start() {} })))
    const client = clientFor(sharedStorage(sessionExpiringIn(-60)), {
      transport: (url, init) => fetchWithRetry(url, { ...init, timeout: 5_000 }),
    })

    const work = client.getSession()

    expect(await settledWithin(work, 6_000)).toBe(true)
    expect((await work).error?.message).toContain("timed out")
  })
})

describe("delays longer than a timer holds", () => {
  it("does not spin on a token that lasts thirty days", async () => {
    send.mockImplementation(async () => tokens("2", 30 * DAYS))
    await started(sharedStorage(sessionExpiringIn(30 * DAYS)), { autoRefreshToken: true })

    await vi.advanceTimersByTimeAsync(10_000)

    expect(send).not.toHaveBeenCalled()
  })

  it("still refreshes such a token a minute before it expires", async () => {
    send.mockImplementation(async () => tokens("2", 30 * DAYS))
    await started(sharedStorage(sessionExpiringIn(30 * DAYS)), { autoRefreshToken: true })

    await vi.advanceTimersByTimeAsync((30 * DAYS - 59) * 1000)

    expect(send).toHaveBeenCalledTimes(1)
  })

  it("does not spin on an enormous Retry-After, and waits no more than an hour", async () => {
    send.mockImplementation(async () => new Response("{}", { status: 429, headers: { "Retry-After": "2592000" } }))
    await started(sharedStorage(sessionExpiringIn(-60)), { autoRefreshToken: true })

    await vi.advanceTimersByTimeAsync(2_000)
    expect(send).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(send).toHaveBeenCalledTimes(2)
  })
})

describe("the delay before a refresh", () => {
  it("is none for a session that has already expired", async () => {
    send.mockImplementation(async () => tokens("2"))
    new AuthClient(AUTH_URL, HEADERS, { initialSession: sessionExpiringIn(-60), autoRefreshToken: true })

    await vi.advanceTimersByTimeAsync(0)

    expect(send).toHaveBeenCalledTimes(1)
  })

  it("is one refresh, not two, for a start with an expired session in custom storage", async () => {
    // The answer takes a moment, so the timer fires while the start is still waiting for it.
    send.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
      return tokens("2")
    })
    clientFor(sharedStorage(sessionExpiringIn(-60)), { autoRefreshToken: true })

    await vi.advanceTimersByTimeAsync(1_000)

    expect(send).toHaveBeenCalledTimes(1)
  })

  it("is none for an expired session set by hand, which only the timer refreshes", async () => {
    const client = await started(sharedStorage(), { autoRefreshToken: true })
    send.mockImplementationOnce(async () => new Response(JSON.stringify({ id: "user-1" })))
    send.mockImplementation(async () => tokens("2"))

    await client.setSession({ accessToken: fakeJwt({ exp: seconds() - 60 }), refreshToken: "refresh-1" })
    await vi.advanceTimersByTimeAsync(0)

    expect(String(send.mock.calls.at(-1)?.[0])).toContain("grant_type=refresh_token")
  })

  it("does not loop when this clock is hours ahead of the server's", async () => {
    let n = 1
    send.mockImplementation(async () => tokens(String(++n), 3600, "user-1", seconds() - 7200))
    const client = await started(sharedStorage(sessionExpiringIn(-3600)), { autoRefreshToken: true })

    await vi.advanceTimersByTimeAsync(10_000)
    const { error } = await client.getSession()

    expect(send).toHaveBeenCalledTimes(1)
    expect(error).toBeNull()
  })

  it("is jittered, and never shorter than Retry-After asks", async () => {
    vi.spyOn(Math, "random").mockReturnValue(1)
    send.mockImplementation(async () => new Response("{}", { status: 429, headers: { "Retry-After": "100" } }))
    await started(sharedStorage(sessionExpiringIn(-60)), { autoRefreshToken: true })
    await vi.advanceTimersByTimeAsync(0)

    await vi.advanceTimersByTimeAsync(119_000)
    expect(send).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(2_000)
    expect(send).toHaveBeenCalledTimes(2)
  })
})

describe("what counts as a refusal", () => {
  const answered = async (status: number, body: object) => {
    const storage = sharedStorage(sessionExpiringIn(-60))
    send.mockImplementation(async () => new Response(JSON.stringify(body), { status }))
    const client = await started(storage)
    await client.getSession()
    return storage.stored() === "" ? "signed out" : "kept"
  }

  it.each([
    [402, { message: "Bandwidth allowance for this plan reached for the month." }],
    [403, { message: "Forbidden" }],
    [404, { message: "no Route matched with those values" }],
    [400, { message: "bad request" }],
    [400, { error_code: "unknown", msg: "something else" }],
    [401, { message: "Invalid API key" }],
  ])("keeps the session on a %i that is not the auth server's: %o", async (status, body) => {
    expect(await answered(status, body)).toBe("kept")
  })

  it.each([
    [400, { code: 400, error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" }],
    [400, { code: "refresh_token_already_used", message: "Invalid Refresh Token: Already Used" }],
    [400, { code: 400, error_code: "session_not_found", msg: "No Valid Session Found" }],
    [400, { code: 400, error_code: "session_expired", msg: "Session Expired" }],
    [400, { code: 400, error_code: "user_banned", msg: "User Banned" }],
    [400, { code: 400, error_code: "validation_failed", msg: "Refresh token is not valid" }],
    [400, { error: "invalid_client", error_description: "Client does not match the session's OAuth client" }],
    [400, { error: "invalid_grant", error_description: "Invalid Refresh Token" }],
    [400, { code: 400, msg: "Invalid Refresh Token" }],
  ])("signs out on the auth server's %i %o", async (status, body) => {
    expect(await answered(status, body)).toBe("signed out")
  })
})

describe("a session signed out in another tab", () => {
  it("is not brought back by an idle tab's refresh", async () => {
    const storage = sharedStorage(sessionExpiringIn(3600))
    const idle = await started(storage)
    const other = await started(storage)
    send.mockImplementation(async () => signedOut())
    await other.signOut()
    send.mockImplementation(async () => tokens("2"))

    const { data } = await idle.refreshSession()

    expect(data.session).toBeNull()
    expect(storage.stored()).toBe("")
  })

  it("is not brought back by a refresh that was in flight", async () => {
    const storage = sharedStorage(sessionExpiringIn(3600))
    const busy = await started(storage)
    const other = await started(storage)
    const { sent, release } = heldBack(() => tokens("2"))
    const refreshing = busy.refreshSession()
    await sent
    send.mockImplementation(async () => signedOut())
    await other.signOut()

    release()
    await refreshing

    expect(storage.stored()).toBe("")
    expect((await busy.getSession()).data.session).toBeNull()
  })

  it("is not presumed when storage cannot be read", async () => {
    const storage = sharedStorage(sessionExpiringIn(3600))
    const client = await started(storage)
    storage.getItem = () => {
      throw new Error("keychain locked")
    }
    send.mockImplementation(async () => tokens("2"))

    const { data } = await client.refreshSession()

    expect(data.session?.accessToken).toBe("access-2")
  })

  it("is dropped at once by a tab that hears of it", async () => {
    const heard: Array<(event: { key: string | null; newValue: string | null }) => void> = []
    vi.stubGlobal("window", {
      location: { href: "http://localhost/", protocol: "http:" },
      addEventListener: (_type: string, listener: (typeof heard)[number]) => heard.push(listener),
    })
    const storage = sharedStorage(sessionExpiringIn(3600))
    const client = await started(storage)
    const events: string[] = []
    client.onAuthStateChange((event) => events.push(event))
    storage.removeItem(STORAGE_KEY)

    for (const listener of heard) listener({ key: STORAGE_KEY, newValue: null })

    expect(events).toContain("SIGNED_OUT")
  })
})

describe("another user signing in in another tab", () => {
  async function twoUsers() {
    const storage = sharedStorage(sessionExpiringIn(3600))
    const first = await started(storage)
    const second = await started(storage)
    const signInSecond = async (): Promise<void> => {
      send.mockImplementationOnce(async () => tokens("b", 7200, "user-2"))
      await second.signInWithPassword({ email: "b@b.com", password: "x" })
    }
    return { storage, first, signInSecond }
  }

  it("is not overwritten by the first tab's refresh", async () => {
    const { storage, first, signInSecond } = await twoUsers()
    const { sent, release } = heldBack(() => tokens("a2"))
    const refreshing = first.refreshSession()
    await sent
    await signInSecond()

    release()
    await refreshing

    expect(userOf(storage)).toBe("user-2")
    expect((await first.getSession()).data.session?.accessToken).toBe("access-a2")
  })

  it("is not taken up by the first tab, which keeps its own user", async () => {
    const { storage, first, signInSecond } = await twoUsers()
    await signInSecond()
    send.mockImplementation(async () => tokens("a2"))

    await first.refreshSession()

    expect((await first.getSession()).data.session?.user.id).toBe("user-1")
    expect(userOf(storage)).toBe("user-2")
  })

  it("is left stored when the first tab's refresh is refused", async () => {
    const { storage, first, signInSecond } = await twoUsers()
    await signInSecond()
    send.mockImplementation(
      async () => new Response(JSON.stringify({ error_code: "session_not_found" }), { status: 400 }),
    )

    await first.refreshSession()

    expect((await first.getSession()).data.session).toBeNull()
    expect(userOf(storage)).toBe("user-2")
  })
})

describe("another tab's session", () => {
  it("is not taken up when it is older than the one held", async () => {
    const storage = sharedStorage(sessionExpiringIn(3600))
    const client = await started(storage)
    storage.setItem(STORAGE_KEY, JSON.stringify(sessionExpiringIn(60, "old")))
    send.mockImplementation(async () => tokens("2"))

    await client.refreshSession()

    expect(String(send.mock.calls[0]?.[1]?.body)).toContain("refresh-1")
  })
})

describe("an expired session is never handed out as good", () => {
  it("says so to a listener at start, offline, from custom storage", async () => {
    const storage = sharedStorage(sessionExpiringIn(-60))
    const client = new AuthClient(AUTH_URL, HEADERS, { storage, autoRefreshToken: false })
    const announced: Array<[string, boolean]> = []
    client.onAuthStateChange((event, session, error) => {
      if (session !== null) announced.push([event, error !== undefined])
    })

    await client.whenReady()

    expect(announced).toEqual([["SIGNED_IN", true]])
  })

  it("says so from getSession where expired sessions are not refreshed", async () => {
    const client = await started(sharedStorage(sessionExpiringIn(-60)), { refreshExpiredToken: false })

    const { data, error } = await client.getSession()

    expect(data.session?.accessToken).toBe("access-1")
    expect(error?.code).toBe("SESSION_NOT_REFRESHED")
  })

  it("treats a 200 that carries no session as no decision", async () => {
    send.mockImplementation(async () => new Response(JSON.stringify({ ok: true })))
    const client = await started(sharedStorage(sessionExpiringIn(-60)), { autoRefreshToken: true })

    const { error } = await client.getSession()
    await vi.advanceTimersByTimeAsync(2_000)

    expect(error).not.toBeNull()
    expect(send.mock.calls.length).toBeGreaterThan(1)
  })
})

describe("signOut({ scope: 'others' })", () => {
  it("keeps this device's session", async () => {
    const storage = sharedStorage(sessionExpiringIn(3600))
    const client = await started(storage)
    send.mockImplementation(async () => signedOut())

    await client.signOut({ scope: "others" })

    expect((await client.getSession()).data.session?.accessToken).toBe("access-1")
    expect(storage.stored()).toContain("refresh-1")
  })

  it("answers with an error when the other sessions could not be ended", async () => {
    const client = await started(sharedStorage(sessionExpiringIn(3600)))

    const { error } = await client.signOut({ scope: "others" })

    expect(error).not.toBeNull()
  })
})
