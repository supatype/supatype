import { afterEach, describe, expect, it, vi } from "vitest"
import jwt from "jsonwebtoken"
import { RealtimeServer, type RealtimeServerDeps } from "../src/server.js"
import type { RealtimeEnv } from "../src/env.js"
import { SECRET, anonKey, connect, isSystem, settle, subscribe, ANY_PORT, testEnv, type Peer } from "./fixtures/socket.js"
import { undeclaredChannels } from "./fixtures/fake-channel-db.js"
import { SessionCheck } from "../src/session-check.js"

/**
 * A sign-out, a revoked session or a deleted user reaches a socket that is already open.
 *
 * The token was verified when it arrived and nothing asked about it again until `exp`, so the
 * socket kept receiving rows for up to an hour. The sessions held are now asked about on a timer and
 * when a token arrives.
 */

const ALICE = "aaaaaaaa-0000-4000-8000-000000000001"
const BOB = "bbbbbbbb-0000-4000-8000-000000000002"
const NIL = "00000000-0000-0000-0000-000000000000"

/** Longer than the one-second interval the servers here are given. */
const PAST_A_SWEEP_MS = 1_500

/** The auth server's sessions, as a test holds them. */
class FakeSessions {
  readonly live = new Set<string>([ALICE, BOB])
  readonly asked: string[][] = []
  failure: Error | null = null
  callable = true
  /** While set, every answer waits for it. */
  gate: Promise<void> | null = null

  async liveSessions(ids: string[]): Promise<ReadonlySet<string>> {
    this.asked.push([...ids].sort())
    const answer = new Set(ids.filter((id) => this.live.has(id)))
    await this.gate
    if (this.failure !== null) throw this.failure
    return answer
  }

  async canAskSessions(): Promise<boolean> {
    return this.callable
  }

  /** Hold every answer back until the returned function is called. */
  hold(): () => void {
    let release = (): void => {}
    this.gate = new Promise((resolve) => (release = resolve))
    return release
  }
}

function tokenFor(sessionId: string, sub = "user"): string {
  return jwt.sign({ sub, role: "authenticated", session_id: sessionId }, SECRET, { expiresIn: 600 })
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const closed = (peer: Peer): Promise<{ code: number; reason: string }> =>
  new Promise((resolve) => peer.ws.once("close", (code, reason) => resolve({ code, reason: String(reason) })))

const authenticated = isSystem("ok", "authenticated")

describe("a socket whose session ends", () => {
  let server: RealtimeServer
  const peers: Peer[] = []

  async function start(sessions: FakeSessions, over: Partial<RealtimeEnv> = {}): Promise<number> {
    const deps: RealtimeServerDeps = { channelDb: undeclaredChannels(), sessions }
    server = new RealtimeServer(testEnv(ANY_PORT, { sessionCheckSeconds: 1, ...over }), deps)
    await server.start()
    return server.port
  }

  async function open(port: number, token: string): Promise<Peer> {
    const peer = await connect(port, token)
    peers.push(peer)
    return peer
  }

  afterEach(async () => {
    vi.restoreAllMocks()
    for (const peer of peers.splice(0)) peer.close()
    await server.stop()
  })

  it("is closed with 4401, and no other socket is", async () => {
    const sessions = new FakeSessions()
    const port = await start(sessions)
    const alice = await open(port, tokenFor(ALICE))
    const bob = await open(port, tokenFor(BOB))
    await alice.next(authenticated)
    await bob.next(authenticated)
    const closing = closed(alice)

    sessions.live.delete(ALICE)

    expect(await closing).toEqual({ code: 4401, reason: "session ended" })
    await settle(bob)
    expect(bob.ws.readyState).toBe(bob.ws.OPEN)
  })

  it("asks once for all sockets, naming each session once", async () => {
    const sessions = new FakeSessions()
    const port = await start(sessions)
    for (const token of [tokenFor(ALICE), tokenFor(ALICE), tokenFor(BOB)]) {
      await (await open(port, token)).next(authenticated)
    }
    sessions.asked.length = 0

    await pause(PAST_A_SWEEP_MS)

    expect(sessions.asked).toEqual([[ALICE, BOB]])
  })

  it("treats an ended token at connect as no token, so a client that reconnects with it does not loop", async () => {
    const sessions = new FakeSessions()
    const port = await start(sessions)
    const token = tokenFor(ALICE)
    const first = await open(port, token)
    await first.next(authenticated)
    const closing = closed(first)
    sessions.live.delete(ALICE)
    await closing

    // What @supatype/client 0.33.0 does on any close: open again with the token it still holds.
    const again = await open(port, token)
    await again.next(isSystem("ok", "connected, send auth message"))
    again.send({ type: "subscribe", channel: "public:task" })
    await again.next(isSystem("error", "authenticate before subscribing"))
    await pause(PAST_A_SWEEP_MS)

    expect(again.ws.readyState).toBe(again.ws.OPEN)
  })

  it("refuses an ended token in an auth message and keeps the identity it had", async () => {
    const sessions = new FakeSessions()
    const port = await start(sessions)
    const peer = await open(port, tokenFor(BOB))
    await peer.next(authenticated)
    sessions.live.delete(ALICE)

    peer.send({ type: "auth", token: tokenFor(ALICE) })
    await peer.next(isSystem("error", "invalid token"))
    peer.send({ type: "subscribe", channel: "public:task" })

    await peer.next(isSystem("ok", "subscribed to public:task"))
  })

  it("holds back a frame sent right behind the connect until the session is answered for", async () => {
    const sessions = new FakeSessions()
    const release = sessions.hold()
    const port = await start(sessions)
    const peer = await open(port, tokenFor(ALICE))
    peer.send({ type: "subscribe", channel: "public:task" })
    await pause(100)
    expect(peer.frames).toEqual([])

    release()

    await peer.next(isSystem("ok", "subscribed to public:task"))
  })

  it("is judged by the session it holds now, not one it held when the question was asked", async () => {
    const sessions = new FakeSessions()
    const port = await start(sessions)
    const peer = await open(port, tokenFor(ALICE))
    await peer.next(authenticated)
    const release = sessions.hold()
    sessions.live.delete(ALICE)
    await vi.waitFor(() => expect(sessions.asked.length).toBeGreaterThan(1), { timeout: 3_000 })
    // Answered before the sweep is: a new sign-in on the same socket.
    sessions.gate = null
    peer.send({ type: "auth", token: tokenFor(BOB) })
    await vi.waitFor(() => expect(peer.frames.filter(authenticated)).toHaveLength(2))

    release()
    await pause(100)

    expect(peer.ws.readyState).toBe(peer.ws.OPEN)
  })

  it("does not stack one sweep on another while the database is slow", async () => {
    const sessions = new FakeSessions()
    const port = await start(sessions)
    await (await open(port, tokenFor(ALICE))).next(authenticated)
    sessions.asked.length = 0
    const release = sessions.hold()

    await pause(2_500)
    expect(sessions.asked).toHaveLength(1)
    release()
  })

  it("keeps every socket when the database cannot answer, and says so once", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const sessions = new FakeSessions()
    const port = await start(sessions)
    const peer = await open(port, tokenFor(ALICE))
    await peer.next(authenticated)
    sessions.failure = new Error("connection terminated unexpectedly")
    sessions.live.clear()

    await pause(2_500)

    expect(peer.ws.readyState).toBe(peer.ws.OPEN)
    const lines = logged.mock.calls.filter(([line]) => String(line).includes("sessions could not be checked"))
    expect(lines).toHaveLength(1)
  })

  it("behaves as before without the function, and starts checking once it appears", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const sessions = new FakeSessions()
    sessions.failure = Object.assign(new Error("function auth.live_sessions(uuid[]) does not exist"), { code: "42883" })
    sessions.callable = false
    sessions.live.delete(ALICE)
    const port = await start(sessions)
    const peer = await open(port, tokenFor(ALICE))
    await peer.next(authenticated)
    await pause(2_500)
    expect(sessions.asked).toHaveLength(1)
    expect(logged.mock.calls.filter(([line]) => String(line).includes("cannot be called"))).toHaveLength(1)

    const closing = closed(peer)
    sessions.failure = null
    sessions.callable = true

    expect((await closing).reason).toBe("session ended")
  })

  it.each([
    ["no session_id", anonKey()],
    ["the nil UUID", tokenFor(NIL)],
    ["a session_id that is not a UUID", tokenFor("my-own-session")],
  ])("never asks about a token with %s", async (_name, token) => {
    const sessions = new FakeSessions()
    const port = await start(sessions)
    const peer = await open(port, token)
    await peer.next(authenticated)

    await pause(PAST_A_SWEEP_MS)

    expect(sessions.asked).toEqual([])
    expect(peer.ws.readyState).toBe(peer.ws.OPEN)
  })

  it("asks about nothing on a shared instance", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const sessions = new FakeSessions()
    sessions.live.clear()
    const routes = { routes: [{ ref: "proj", jwtSecret: SECRET, tier: "free", status: "active" }] }
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(routes)))
    const port = await start(sessions, { multiTenant: true, routingTableUrl: "http://routing.invalid" })
    const peer = await connect(port, tokenFor(ALICE), "project=proj")
    peers.push(peer)
    await peer.next(authenticated)

    await pause(PAST_A_SWEEP_MS)

    expect(sessions.asked).toEqual([])
  })

  describe("telling the client why", () => {
    const welcome = async (port: number, token?: string) => {
      const peer = await connect(port, token)
      peers.push(peer)
      return peer.next(isSystem("ok"))
    }

    it("marks the first frame of a token whose session has ended, and no other", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {})
      const sessions = new FakeSessions()
      sessions.live.delete(ALICE)
      const port = await start(sessions)

      expect(await welcome(port, tokenFor(ALICE))).toMatchObject({ code: "session_ended" })
      expect(await welcome(port, tokenFor(BOB))).not.toHaveProperty("code")
      expect(await welcome(port)).not.toHaveProperty("code")
    })

    it("logs a refused token now and then, without the session id in full", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {})
      const sessions = new FakeSessions()
      sessions.live.clear()
      const port = await start(sessions)
      const token = tokenFor(ALICE)

      for (let i = 0; i < 3; i++) await welcome(port, token)

      const lines = logged.mock.calls.map(([line]) => String(line)).filter((line) => line.includes("was refused"))
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain(ALICE.slice(0, 8))
      expect(lines[0]).not.toContain(ALICE)
      expect(lines[0]).not.toContain(token.slice(0, 20))
    })
  })

  describe("that the server has told to close", () => {
    /** Two members of one channel. The first then stops reading, as a client that ignores a close does. */
    async function deafMember(port: number, token: string): Promise<{ deaf: Peer; other: Peer }> {
      const deaf = await open(port, token)
      const other = await open(port, tokenFor(BOB))
      for (const peer of [deaf, other]) {
        await peer.next(authenticated)
        await subscribe(peer, "public:room")
      }
      deaf.ws.pause()
      return { deaf, other }
    }

    async function heardFrom(deaf: Peer, other: Peer): Promise<number> {
      deaf.send({ type: "broadcast", channel: "public:room", event: "late", payload: {} })
      await pause(200)
      await settle(other)
      return other.frames.filter((frame) => frame.type === "broadcast").length
    }

    it("is not listened to once its session ended", async () => {
      const sessions = new FakeSessions()
      const port = await start(sessions)
      const { deaf, other } = await deafMember(port, tokenFor(ALICE))
      sessions.live.delete(ALICE)
      await pause(PAST_A_SWEEP_MS)

      expect(await heardFrom(deaf, other)).toBe(0)
      deaf.ws.terminate()
    })

    it("is not listened to once its token expired", async () => {
      const port = await start(new FakeSessions())
      const brief = jwt.sign({ sub: "brief", role: "authenticated" }, SECRET, { expiresIn: 2 })
      const { deaf, other } = await deafMember(port, brief)
      await pause(2_200)

      expect(await heardFrom(deaf, other)).toBe(0)
      deaf.ws.terminate()
    })
  })

  it("backs off and names the cause when the call is refused though it looks callable", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const sessions = new FakeSessions()
    sessions.failure = Object.assign(new Error("permission denied for table sessions"), { code: "42501" })
    const port = await start(sessions)
    await (await open(port, tokenFor(ALICE))).next(authenticated)

    await pause(4_500)

    // The connect, then the first sweep which finds it callable; the next waits twice the interval.
    expect(sessions.asked.length).toBeLessThanOrEqual(3)
    const lines = logged.mock.calls.map(([line]) => String(line))
    expect(lines.filter((line) => line.includes("though it is there"))).toHaveLength(1)
    expect(lines.find((line) => line.includes("though it is there"))).toContain("permission denied for table sessions")
  }, 10_000)

  describe("watching as a viewer in the inspector", () => {
    const stream = (viewer: string): Promise<Response> =>
      fetch(`http://127.0.0.1:${server.adminPort}/admin/v1/stream?view=viewer`, {
        headers: {
          Authorization: `Bearer ${jwt.sign({ role: "service_role" }, SECRET, { expiresIn: 600 })}`,
          "x-supatype-viewer-authorization": `Bearer ${viewer}`,
        },
        signal: AbortSignal.timeout(4_000),
      })

    it("is refused a stream for a session that has ended", async () => {
      const sessions = new FakeSessions()
      sessions.live.delete(ALICE)
      await start(sessions, { adminPort: ANY_PORT })

      const res = await stream(tokenFor(ALICE))

      expect(res.status).toBe(400)
    })

    it("has its stream ended when the session ends", async () => {
      const sessions = new FakeSessions()
      await start(sessions, { adminPort: ANY_PORT })
      const res = await stream(tokenFor(ALICE))
      expect(res.status).toBe(200)

      sessions.live.delete(ALICE)

      // Resolves only if the server ends the response; a stream left open times the fetch out.
      await expect(res.text()).resolves.toContain("ready")
    })
  })
})

describe("sockets that arrive together", () => {
  const claimsFor = (session_id: string) => ({ sub: "user", role: "authenticated", session_id })
  const id = (n: number): string => `cccccccc-0000-4000-8000-00000000000${n}`

  it("are asked about in one question, one question at a time", async () => {
    const sessions = new FakeSessions()
    for (const n of [1, 2, 3, 4, 5]) sessions.live.add(id(n))
    const release = sessions.hold()
    const check = new SessionCheck(sessions, 60_000, () => {})
    const first = check.admits(claimsFor(id(1)))
    await pause(10)

    const rest = [2, 3, 4, 5, 9].map((n) => check.admits(claimsFor(id(n))))
    await pause(10)
    expect(sessions.asked).toEqual([[id(1)]])
    release()

    await expect(Promise.all([first, ...rest])).resolves.toEqual([true, true, true, true, true, false])
    expect(sessions.asked).toEqual([[id(1)], [id(2), id(3), id(4), id(5), id(9)]])
  })
})
