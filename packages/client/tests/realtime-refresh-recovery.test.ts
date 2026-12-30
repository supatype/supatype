/**
 * A socket the server would not authenticate is opened again once the token is refreshed, and a
 * refused refresh after a close (a ban) ends in one anonymous socket, not a loop.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createClient } from "../src/index.js"
import type { Session } from "../src/types.js"
import { createMockWebSocketClass, simulateServerMessage, tokenOf, subscribedChannels } from "./helpers/mock-websocket.js"
import { fakeJwt } from "./support/jwt.js"

const NOW = new Date("2026-01-01T00:00:00Z")
const ANON_KEY = fakeJwt({ role: "anon" })
const NOT_AUTHENTICATED = "connected, send auth message to authenticate"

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
const token = (n: number, ttl = 3600): string => fakeJwt({ role: "authenticated", sub: "user-1", exp: seconds() + ttl, n })

const session = (ttl: number): Session => ({
  accessToken: token(1, ttl),
  tokenType: "bearer",
  expiresIn: 3600,
  expiresAt: seconds() + ttl,
  refreshToken: "refresh-1",
  user,
})

const answer = (n: number): Response =>
  new Response(
    JSON.stringify({ access_token: token(n), refresh_token: `refresh-${n}`, expires_in: 3600, expires_at: seconds() + 3600, user }),
  )

const banned = (): Response =>
  new Response(JSON.stringify({ error_code: "user_banned", msg: "Invalid Refresh Token: User Banned" }), { status: 400 })

const offline = (): Promise<Response> => Promise.reject(new TypeError("fetch failed"))

let MockWS: ReturnType<typeof createMockWebSocketClass>
let send: ReturnType<typeof vi.fn<typeof fetch>>

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  MockWS = createMockWebSocketClass()
  vi.stubGlobal("WebSocket", MockWS.MockWebSocket)
  vi.spyOn(Math, "random").mockReturnValue(0)
  send = vi.fn<typeof fetch>(offline)
  vi.stubGlobal("fetch", send)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const settle = async (ms = 0): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms))

async function connected(ttl: number) {
  const client = createClient({ url: "http://localhost:18473", anonKey: ANON_KEY, initialSession: session(ttl) })
  const events: string[] = []
  client.auth.onAuthStateChange((event) => events.push(event))
  client.realtime.channel("public:task").subscribe()
  await settle()
  return { client, events }
}

const newest = () => MockWS.instances.at(-1)!

const welcome = (message: string, code?: string): void =>
  simulateServerMessage(newest(), { type: "system", status: "ok", message, ...(code !== undefined && { code }) })

describe("a socket opened while the token could not be refreshed", () => {
  it("is opened again, with its channels, once the refresh goes through", async () => {
    const { client } = await connected(-60)
    welcome(NOT_AUTHENTICATED)
    send.mockImplementation(async () => answer(2))

    await settle(1_000)

    expect(MockWS.instances).toHaveLength(2)
    expect(tokenOf(newest())).toBe(client.auth.currentAccessToken)
    expect(subscribedChannels(newest())).toContain("public:task")
    client.realtime.disconnect()
  })

  it("is left alone when the server authenticated it", async () => {
    const { client } = await connected(3600)
    welcome("authenticated")
    send.mockImplementation(async () => answer(2))

    await client.auth.refreshSession()
    await settle(1_000)

    expect(MockWS.instances).toHaveLength(1)
    client.realtime.disconnect()
  })
})

describe("a socket closed because its session ended", () => {
  const close = (): void => {
    const ws = newest()
    ws.readyState = 3
    // Node 22 has no CloseEvent to construct, so an event with its fields stands in.
    ws.onclose?.(Object.assign(new Event("close"), { code: 4401, reason: "session ended", wasClean: true }))
  }

  it("ends in one anonymous socket when the user is banned", async () => {
    const { client, events } = await connected(3600)
    welcome("authenticated")
    send.mockImplementation(async () => banned())

    close()
    await settle(1_000)
    welcome("authenticated")
    await settle(120_000)

    expect(events).toContain("SIGNED_OUT")
    expect(MockWS.instances.map(tokenOf).slice(1)).toEqual([ANON_KEY])
    expect(send).toHaveBeenCalledTimes(1)
    client.realtime.disconnect()
  })

  it("does not loop while the refresh cannot be sent, and recovers when it can", async () => {
    const { client, events } = await connected(3600)
    welcome("authenticated")

    close()
    await settle(1_000)
    welcome(NOT_AUTHENTICATED, "session_ended")
    await settle(100)
    welcome(NOT_AUTHENTICATED, "session_ended")
    await settle(10_000)
    const whileOffline = MockWS.instances.length

    send.mockImplementation(async () => answer(2))
    await settle(31_000)

    expect(whileOffline).toBe(3)
    expect(events).not.toContain("SIGNED_OUT")
    expect(MockWS.instances).toHaveLength(4)
    expect(tokenOf(newest())).toBe(client.auth.currentAccessToken)
    client.realtime.disconnect()
  })
})
