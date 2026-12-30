/**
 * A refresh answers for the session it was sent for. A newer one, from another tab or a sign-in
 * made while it was in flight, is neither deleted by its refusal nor replaced by its success.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { AuthClient } from "../src/auth.js"
import type { AuthStorage } from "../src/types.js"

const AUTH_URL = "http://localhost:18473/auth/v1"
const HEADERS = { apikey: "anon" }

const user = { id: "user-1", email: "a@b.com" }

const tokens = (name: string): Response =>
  new Response(JSON.stringify({ access_token: `access-${name}`, refresh_token: `refresh-${name}`, expires_in: 3600, user }))

const refused = (): Response => new Response(JSON.stringify({ error_code: "refresh_token_not_found" }), { status: 400 })

/** Storage two tabs share. */
function sharedStorage(): AuthStorage & { stored: () => string } {
  const items = new Map<string, string>()
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    stored: () => [...items.values()].join(),
  }
}

describe("refreshSession() and a newer session", () => {
  let answer: (body: string) => Promise<Response>

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>((_url, init) => answer(String(init?.body))))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  async function tab(storage: AuthStorage, name: string): Promise<AuthClient> {
    const client = new AuthClient(AUTH_URL, HEADERS, { storage, autoRefreshToken: false })
    answer = async () => tokens(name)
    await client.signInWithPassword({ email: user.email, password: "x" })
    return client
  }

  const held = async (client: AuthClient): Promise<string | undefined> =>
    (await client.getSession()).data.session?.accessToken

  /** Answers the next request only once `release` is called. */
  function heldBack(response: () => Response): () => void {
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    answer = () => gate.then(response)
    return release
  }

  const failures: Array<[string, () => Promise<Response>]> = [
    ["refused", async () => refused()],
    ["lost to the network", () => Promise.reject(new TypeError("fetch failed"))],
  ]

  it.each(failures)("keeps and adopts another tab's session when this one's refresh is %s", async (_name, fail) => {
    const storage = sharedStorage()
    const first = await tab(storage, "a")
    await tab(storage, "b")
    answer = fail

    const { error } = await first.refreshSession()

    expect(error).not.toBeNull()
    expect(storage.stored()).toContain("refresh-b")
    expect(await held(first)).toBe("access-b")
  })

  it("keeps a sign-in made in this tab while the refused refresh was in flight", async () => {
    const storage = sharedStorage()
    const client = await tab(storage, "a")
    const release = heldBack(refused)
    const refreshing = client.refreshSession()
    answer = async () => tokens("b")
    await client.signInWithPassword({ email: user.email, password: "x" })

    release()
    await refreshing

    expect(await held(client)).toBe("access-b")
    expect(storage.stored()).toContain("refresh-b")
  })

  it("does not bring a signed-out session back when its refresh then succeeds", async () => {
    const storage = sharedStorage()
    const client = await tab(storage, "a")
    const release = heldBack(() => tokens("a2"))
    const refreshing = client.refreshSession()
    answer = async () => new Response("{}")
    await client.signOut()

    release()
    await refreshing

    expect(await held(client)).toBeUndefined()
    expect(storage.stored()).toBe("")
  })

  it("still signs out when the refused session is the only one", async () => {
    const storage = sharedStorage()
    const client = await tab(storage, "a")
    answer = async () => refused()

    await client.refreshSession()

    expect(await held(client)).toBeUndefined()
    expect(storage.stored()).toBe("")
  })
})
