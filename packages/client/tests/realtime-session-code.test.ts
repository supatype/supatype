/**
 * A socket opened with a token of an ended session is not closed: the first frame says
 * `session_ended`. The client refreshes once and opens another, so a session that ended while the
 * socket was down, or a token the auth client has since replaced, does not leave it unheard.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createClient } from "../src/index.js"
import type { Session } from "../src/types.js"
import { createMockWebSocketClass, simulateServerMessage, tokenOf } from "./helpers/mock-websocket.js"
import { fakeJwt } from "./support/jwt.js"

const inAnHour = Math.floor(Date.now() / 1000) + 3600
const ANON_KEY = fakeJwt({ role: "anon" })
const token = (n: number): string => fakeJwt({ role: "authenticated", sub: "user-1", exp: inAnHour, n })

const user = {
  id: "user-1",
  email: "a@b.com",
  role: "authenticated",
  appMetadata: {},
  userMetadata: {},
  createdAt: "2024-01-01T00:00:00Z",
  updatedAt: "2024-01-01T00:00:00Z",
}

const initialSession: Session = {
  accessToken: token(1),
  tokenType: "bearer",
  expiresIn: 3600,
  expiresAt: inAnHour,
  refreshToken: "refresh-1",
  user,
}

const answers = (n: number): Response =>
  new Response(
    JSON.stringify({ access_token: token(n), refresh_token: `refresh-${n}`, token_type: "bearer", expires_in: 3600, user }),
  )

const refused = (): Response =>
  new Response(JSON.stringify({ error_code: "session_not_found", msg: "Session not found" }), { status: 400 })

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe("a first frame that says the session ended", () => {
  let MockWS: ReturnType<typeof createMockWebSocketClass>

  beforeEach(() => {
    MockWS = createMockWebSocketClass()
    vi.stubGlobal("WebSocket", MockWS.MockWebSocket)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  async function connected(...responses: Array<() => Response>) {
    const send = vi.fn<typeof fetch>()
    for (const respond of responses) send.mockImplementationOnce(async () => respond())
    vi.stubGlobal("fetch", send)
    const client = createClient({ url: "http://localhost:18473", anonKey: ANON_KEY, initialSession })
    const statuses: string[] = []
    client.realtime.channel("public:task").subscribe((status) => statuses.push(status))
    await vi.waitFor(() => expect(client.realtime.isConnected).toBe(true))
    return { client, send, statuses }
  }

  const welcome = (ended: boolean): void =>
    simulateServerMessage(MockWS.instances.at(-1)!, {
      type: "system",
      status: "ok",
      message: ended ? "connected, send auth message to authenticate" : "authenticated",
      ...(ended && { code: "session_ended" }),
    })

  const tokens = (): Array<string | null> => MockWS.instances.map(tokenOf)

  it("refreshes the session and opens another socket", async () => {
    const { client, statuses } = await connected(() => answers(2))

    welcome(true)

    await vi.waitFor(() => expect(tokens()).toEqual([token(1), token(2)]))
    expect(statuses).not.toContain("CHANNEL_ERROR")
    client.realtime.disconnect()
  })

  it("refreshes the token the auth client holds now, not the one the socket was opened with", async () => {
    const { client, send } = await connected(() => answers(2), refused)
    await client.auth.refreshSession()

    welcome(true)

    await vi.waitFor(() => expect(tokens().at(-1)).toBe(ANON_KEY))
    expect(send).toHaveBeenCalledTimes(2)
    expect(String(send.mock.calls[1]![1]?.body)).toContain("refresh-2")
    client.realtime.disconnect()
  })

  it("refreshes once, however often it is told", async () => {
    const { client, send } = await connected(() => answers(2), () => answers(3))
    welcome(true)
    await vi.waitFor(() => expect(MockWS.instances).toHaveLength(2))

    await vi.waitFor(() => expect(client.realtime.isConnected).toBe(true))
    welcome(true)
    await pause(100)

    expect(send).toHaveBeenCalledTimes(1)
    expect(MockWS.instances).toHaveLength(2)
    client.realtime.disconnect()
  })

  it("refreshes again after a socket has authenticated in between", async () => {
    const { client, send } = await connected(() => answers(2), () => answers(3))
    welcome(true)
    await vi.waitFor(() => expect(MockWS.instances).toHaveLength(2))
    await vi.waitFor(() => expect(client.realtime.isConnected).toBe(true))
    welcome(false)

    welcome(true)

    await vi.waitFor(() => expect(tokens().at(-1)).toBe(token(3)))
    expect(send).toHaveBeenCalledTimes(2)
    client.realtime.disconnect()
  })
})
