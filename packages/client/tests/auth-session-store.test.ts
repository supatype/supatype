/**
 * Who the session store belongs to, what a store that keeps nothing means, what a refused redirect
 * may touch, and how often a refresh that cannot succeed yet is asked again.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { AuthClient } from "../src/auth.js"
import type { AuthStorage, Session } from "../src/types.js"
import {
  AUTH_URL,
  HEADERS,
  STORAGE_KEY,
  clientFor,
  fakeLocks,
  heldBack,
  offline,
  seconds,
  sessionExpiringIn,
  sharedStorage,
  started,
  tokens,
  userOf,
} from "./support/refresh.js"
import { stubBrowser } from "./support/browser.js"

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

const HOUR = 3_600_000
const signedOut = (): Response => new Response(null, { status: 204 })
const refused = (): Response =>
  new Response(JSON.stringify({ code: 400, error_code: "refresh_token_not_found", msg: "gone" }), { status: 400 })
const answering = (status: number, headers: Record<string, string> = {}): (() => Promise<Response>) => {
  return async () => new Response(JSON.stringify({ message: "not now" }), { status, headers })
}
const tokenOf = (storage: { stored: () => string }): string | undefined =>
  /"refreshToken":"([^"]+)"/.exec(storage.stored())?.[1]

const signIn = async (client: AuthClient, name: string, userId = "user-1"): Promise<void> => {
  send.mockImplementationOnce(async () => tokens(name, 3600, userId))
  await client.signInWithPassword({ email: "a@b.com", password: "pw" })
}

const refresh = async (client: AuthClient, name: string): Promise<void> => {
  send.mockImplementationOnce(async () => tokens(name))
  await vi.advanceTimersByTimeAsync(5_000)
  await client.refreshSession()
}

/** Two tabs of user-1, after the second has signed in as user-2. */
async function twoUsers() {
  const storage = sharedStorage(sessionExpiringIn(3600))
  const first = await started(storage)
  const second = await started(storage)
  await signIn(second, "u2", "user-2")
  return { storage, first, second }
}

describe("a store that keeps nothing", () => {
  it("signs nobody out at the next refresh", async () => {
    const nothing: AuthStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
    const client = clientFor(nothing, { autoRefreshToken: true })
    await client.whenReady()
    await signIn(client, "1")
    send.mockImplementation(async () => tokens("2"))

    await vi.advanceTimersByTimeAsync(HOUR)

    expect(client.currentAccessToken).toBe("access-2")
  })

  it("is what a session held only in the cookie is, once the cookie has expired", async () => {
    const held = JSON.stringify(sessionExpiringIn(3600))
    const page = { cookie: `st-auth-token=${encodeURIComponent(held)}` }
    vi.stubGlobal("document", page)
    stubBrowser("https://app.example/")
    const client = new AuthClient(AUTH_URL, HEADERS, { autoRefreshToken: false })
    await client.whenReady()
    page.cookie = ""
    send.mockImplementation(async () => tokens("2"))

    await client.refreshSession()

    expect(client.currentAccessToken).toBe("access-2")
  })
})

describe("a tab that stopped saving", () => {
  it("saves again once the store holds its own user", async () => {
    const { storage, first, second } = await twoUsers()
    await refresh(first, "mine")
    await signIn(second, "back")

    for (const name of ["c2", "c3"]) await refresh(first, name)

    expect(tokenOf(storage)).toBe("refresh-c3")
  })

  it("saves the answer to a refresh that was out when its user came back", async () => {
    const { storage, first, second } = await twoUsers()
    await refresh(first, "mine")
    const answer = heldBack(send, () => tokens("late"))
    const refreshing = first.refreshSession()
    await answer.sent
    await signIn(second, "back")
    answer.release()
    await refreshing

    expect(tokenOf(storage)).toBe("refresh-late")
  })

  it("saves again after a refusal that found its own user's newer session", async () => {
    const { storage, first, second } = await twoUsers()
    await refresh(first, "mine")
    const answer = heldBack(send, refused)
    const refreshing = first.refreshSession()
    await answer.sent
    await signIn(second, "back")
    answer.release()
    await refreshing

    await refresh(first, "after")

    expect(tokenOf(storage)).toBe("refresh-after")
  })
})

describe("signing out with another user in the store", () => {
  it("leaves their session, and again on a second sign-out", async () => {
    const { storage, first } = await twoUsers()
    send.mockImplementation(async () => signedOut())

    await first.signOut()
    await first.signOut()

    expect(first.currentAccessToken).toBeNull()
    expect(userOf(storage)).toBe("user-2")
  })

  it("clears the store when it holds the signing-out user again", async () => {
    const { storage, first, second } = await twoUsers()
    await refresh(first, "mine")
    await signIn(second, "back")
    send.mockImplementation(async () => signedOut())

    await first.signOut()

    expect(storage.stored()).toBe("")
  })
})

describe("an initialSession over another user's stored one", () => {
  it("is a sign-in when it is the newer: its refreshed tokens are saved", async () => {
    const storage = sharedStorage(sessionExpiringIn(-600, "old", "user-2"))
    const client = clientFor(storage, { initialSession: sessionExpiringIn(-60) })
    send.mockImplementation(async () => tokens("new"))

    await client.getSession()

    expect(tokenOf(storage)).toBe("refresh-new")
  })

  it("leaves a newer stored session, and the tab that holds it, when it is stale", async () => {
    const heard = listeningWindow()
    const storage = sharedStorage(sessionExpiringIn(3600, "fresh", "user-2"))
    const live = await started(storage)
    // As a browser does, tell the other tabs when an item is removed.
    const remove = storage.removeItem
    storage.removeItem = (key) => {
      void remove(key)
      for (const listener of heard) listener({ key, newValue: null, storageArea: storage })
    }
    const client = clientFor(storage, { initialSession: sessionExpiringIn(-60, "stale") })
    send.mockImplementation(async () => refused())

    await client.getSession()

    expect(tokenOf(storage)).toBe("refresh-fresh")
    expect(live.currentAccessToken).toBe("access-fresh")
  })
})

describe("the auth cookie", () => {
  it("is written by the time a sign-in resolves", async () => {
    const page = { cookie: "" }
    vi.stubGlobal("document", page)
    stubBrowser("https://app.example/")
    const client = new AuthClient(AUTH_URL, HEADERS, { autoRefreshToken: false })
    await client.whenReady()

    await signIn(client, "1")

    expect(page.cookie).toContain("st-auth-token=")
  })
})

describe("a signed-out idle tab", () => {
  it("sends no refresh request", async () => {
    const storage = sharedStorage(sessionExpiringIn(3600))
    const idle = await started(storage, { autoRefreshToken: true })
    const other = await started(storage)
    send.mockImplementation(async () => signedOut())
    await other.signOut()
    send.mockClear()

    await vi.advanceTimersByTimeAsync(2 * HOUR)

    expect(send).not.toHaveBeenCalled()
    expect(idle.currentAccessToken).toBeNull()
  })
})

describe("an auth server whose clock disagrees", () => {
  it("does not have a token nearly expired on arrival refreshed every second", async () => {
    send.mockImplementation(async () => tokens("2", 3600, "user-1", seconds() - 3598))
    clientFor(sharedStorage(sessionExpiringIn(-60)), { autoRefreshToken: true })

    await vi.advanceTimersByTimeAsync(60_000)

    expect(send).toHaveBeenCalledTimes(1)
  })

  it("does not have a token believed for longer than it lasts", async () => {
    send.mockImplementation(async () => tokens("2", 3600, "user-1", seconds() + 7200))
    const client = await started(sharedStorage(sessionExpiringIn(3600)))

    const { data } = await client.refreshSession()

    expect(data.session?.expiresAt).toBe(seconds() + 3600)
  })
})

describe("a refresh that cannot succeed yet", () => {
  it("is asked less often when the answer is a 4xx that refuses nothing", async () => {
    send.mockImplementation(answering(402))
    const client = clientFor(sharedStorage(sessionExpiringIn(-60)), { autoRefreshToken: true })

    await vi.advanceTimersByTimeAsync(HOUR)

    expect(send.mock.calls.length).toBeLessThanOrEqual(16)
    expect(client.currentAccessToken).toBe("access-1")
  })

  it("is not asked again at start while a Retry-After runs", async () => {
    send.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
      return answering(429, { "Retry-After": "60" })()
    })
    clientFor(sharedStorage(sessionExpiringIn(-60)), { autoRefreshToken: true })

    await vi.advanceTimersByTimeAsync(20_000)

    expect(send).toHaveBeenCalledTimes(1)
  })

  it("is still asked again after the clock is set back", async () => {
    const client = await started(sharedStorage(sessionExpiringIn(-60)), { autoRefreshToken: true })
    vi.setSystemTime(Date.now() - 2 * HOUR)
    send.mockClear()
    send.mockImplementation(async () => tokens("2"))

    await vi.advanceTimersByTimeAsync(600_000)

    expect(send).toHaveBeenCalled()
    expect(client.currentAccessToken).toBe("access-2")
  })
})

describe("a redirect that carries an error", () => {
  const REFUSED = "https://app.example/?error=access_denied&error_description=Link+expired"
  const BAD_TOKENS = "https://app.example/#access_token=a.b.c&refresh_token=theirs"

  it.each([
    ["an error", REFUSED],
    ["tokens the server refuses", BAD_TOKENS],
  ])("with %s leaves the stored session and this page signed out", async (_what, href) => {
    const held: Session = sessionExpiringIn(3600)
    const { store } = stubBrowser(href, { [STORAGE_KEY]: JSON.stringify(held) })
    send.mockImplementation(answering(401))
    const client = new AuthClient(AUTH_URL, HEADERS, { autoRefreshToken: false })
    const events: string[] = []
    client.onAuthStateChange((event) => events.push(event))

    const { error } = await client.initialize()

    expect(error).not.toBeNull()
    expect(store.get(STORAGE_KEY)).toContain("refresh-1")
    expect(client.currentAccessToken).toBeNull()
    expect(events.at(-1)).toBe("SIGNED_OUT")
  })

  it("lets nothing be changed as the stored user, and leaves other tabs signed in", async () => {
    stubBrowser(REFUSED, { [STORAGE_KEY]: JSON.stringify(sessionExpiringIn(3600)) })
    const other = new AuthClient(AUTH_URL, HEADERS, { autoRefreshToken: false, detectSessionInUrl: false })
    const client = new AuthClient(AUTH_URL, HEADERS, { autoRefreshToken: false })
    await client.initialize()

    const { error } = await client.updateUser({ password: "new-password" })
    await client.signOut()

    expect(error).not.toBeNull()
    expect(send).not.toHaveBeenCalled()
    expect(other.currentAccessToken).toBe("access-1")
    expect(window.localStorage.getItem(STORAGE_KEY)).toContain("refresh-1")
  })
})

interface Heard {
  key: string | null
  newValue: string | null
  storageArea: unknown
}

/** A window that keeps its storage listeners. */
function listeningWindow(): Array<(event: Heard) => void> {
  const heard: Array<(event: Heard) => void> = []
  vi.stubGlobal("window", {
    location: { href: "http://localhost/", protocol: "http:" },
    addEventListener: (_type: string, listener: (event: Heard) => void) => heard.push(listener),
    removeEventListener: (_type: string, listener: (event: Heard) => void) => heard.splice(heard.indexOf(listener), 1),
  })
  return heard
}

describe("the storage listener", () => {
  it("takes no notice of another store", async () => {
    const heard = listeningWindow()
    const client = await started(sharedStorage(sessionExpiringIn(3600)))

    for (const listener of heard) listener({ key: STORAGE_KEY, newValue: null, storageArea: {} })

    expect(client.currentAccessToken).toBe("access-1")
  })

  it("removes itself once its client is gone", async () => {
    const heard = listeningWindow()
    vi.stubGlobal(
      "WeakRef",
      class {
        deref(): undefined {
          return undefined
        }
      },
    )
    await started(sharedStorage(sessionExpiringIn(3600)))
    expect(heard).toHaveLength(1)

    heard[0]?.({ key: STORAGE_KEY, newValue: null, storageArea: null })

    expect(heard).toHaveLength(0)
  })
})

describe("a platform that cannot read a body as bytes", () => {
  it("still signs in, as React Native before FileReader.readAsArrayBuffer", async () => {
    send.mockImplementation(async () => {
      const answer = tokens("1")
      const copy = answer.clone()
      copy.arrayBuffer = () => Promise.reject(new Error("FileReader.readAsArrayBuffer is not implemented"))
      answer.clone = () => copy
      return answer
    })
    const client = await started(sharedStorage())

    const { data } = await client.signInWithPassword({ email: "a@b.com", password: "pw" })

    expect(data.session?.accessToken).toBe("access-1")
  })
})
