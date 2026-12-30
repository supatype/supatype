/**
 * The server closes a socket whose session ended (4401 "session ended"). The token it was opened
 * with has not expired, so nothing on the client would refresh it: reconnecting as before opened a
 * socket with the same dead token, and every channel on it was refused.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { createClient } from "../src/index.js"
import type { Session } from "../src/types.js"
import { closeEvent } from "./helpers/close-event.js"
import { createMockWebSocketClass, tokenOf } from "./helpers/mock-websocket.js"
import { fakeJwt } from "./support/jwt.js"

const inAnHour = Math.floor(Date.now() / 1000) + 3600
const ANON_KEY = fakeJwt({ role: "anon" })
const OLD_TOKEN = fakeJwt({ role: "authenticated", sub: "user-1", exp: inAnHour, n: 1 })
const NEW_TOKEN = fakeJwt({ role: "authenticated", sub: "user-1", exp: inAnHour, n: 2 })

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
  accessToken: OLD_TOKEN,
  tokenType: "bearer",
  expiresIn: 3600,
  expiresAt: inAnHour,
  refreshToken: "refresh-1",
  user,
}

const refreshed = (): Response =>
  new Response(
    JSON.stringify({ access_token: NEW_TOKEN, refresh_token: "refresh-2", token_type: "bearer", expires_in: 3600, user }),
  )

const refused = (): Response =>
  new Response(JSON.stringify({ error_code: "session_not_found", msg: "Session not found" }), { status: 400 })

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe("a socket closed because the session ended", () => {
  let MockWS: ReturnType<typeof createMockWebSocketClass>

  beforeEach(() => {
    MockWS = createMockWebSocketClass()
    vi.stubGlobal("WebSocket", MockWS.MockWebSocket)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  /** A signed-in client with one channel, on an open socket, whose refreshes `answer` answers. */
  async function connected(answer: () => Promise<Response>) {
    const send = vi.fn<typeof fetch>(answer)
    vi.stubGlobal("fetch", send)
    const client = createClient({ url: "http://localhost:18473", anonKey: ANON_KEY, initialSession })
    client.realtime.channel("public:task").subscribe()
    await vi.waitFor(() => expect(client.realtime.isConnected).toBe(true))
    return { client, send }
  }

  const close = (reason: string): void => MockWS.instances.at(-1)!.onclose?.(closeEvent(4401, reason))

  const nextSocket = async (): Promise<string | null> => {
    await vi.waitFor(() => expect(MockWS.instances).toHaveLength(2), { timeout: 4_000 })
    return tokenOf(MockWS.instances[1]!)
  }

  it("refreshes the session before reconnecting", async () => {
    const { client } = await connected(async () => refreshed())

    close("session ended")

    expect(await nextSocket()).toBe(NEW_TOKEN)
    client.realtime.disconnect()
  })

  it("waits for a refresh slower than the reconnect backoff", async () => {
    const { client } = await connected(async () => {
      await pause(1_500)
      return refreshed()
    })

    close("session ended")

    expect(await nextSocket()).toBe(NEW_TOKEN)
    client.realtime.disconnect()
  })

  it("signs out and reconnects as anon when the refresh is refused", async () => {
    const { client } = await connected(async () => refused())

    close("session ended")

    expect(await nextSocket()).toBe(ANON_KEY)
    expect((await client.auth.getSession()).data.session).toBeNull()
    client.realtime.disconnect()
  })

  it("leaves an expired token to the usual refresh, which goes by the clock", async () => {
    const { client, send } = await connected(async () => refreshed())

    close("token expired")

    expect(await nextSocket()).toBe(OLD_TOKEN)
    expect(send).not.toHaveBeenCalled()
    client.realtime.disconnect()
  })
})
