import jwt from "jsonwebtoken"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { WebSocket } from "ws"
import { verifyToken } from "../src/auth.js"
import { RealtimeServer } from "../src/server.js"
import { undeclaredChannels } from "./fixtures/fake-channel-db.js"
import { ANY_PORT, SECRET, connect, isSystem, serviceToken, subscribe, testEnv, userToken, type Peer } from "./fixtures/socket.js"

// The gateway refuses a `supatype_*` claim on every data-plane request it can see. It cannot see a
// token sent inside the socket, so realtime applies the same rule wherever it verifies one.

function tokenWith(extra: Record<string, unknown>, role = "authenticated"): string {
  return jwt.sign({ sub: "mallory", role, ...extra }, SECRET, { expiresIn: 600 })
}

const studio = tokenWith({ supatype_studio: "write" })

describe("which claim names verifyToken refuses", () => {
  it.each([
    "supatype_studio",
    "SUPATYPE_STUDIO",
    "Supatype_Studio",
    "\u017fupatype_studio",
    "supatype_",
    "SUPATYPE_MCP_TOOL",
    "supatype_mcp_tool2",
  ])("refuses %s", (name) => {
    expect(verifyToken(tokenWith({ [name]: "x" }), SECRET)).toBeNull()
  })

  it("refuses the tool claim when another reserved claim rides with it", () => {
    expect(verifyToken(tokenWith({ supatype_mcp_tool: "t", supatype_studio: "read" }), SECRET)).toBeNull()
  })

  it.each([
    ["the app MCP tool claim, which the gateway lets through", { supatype_mcp_tool: "t" }],
    ["a name without the underscore", { supatype: "x" }],
    ["a name that only contains the prefix", { app_supatype_x: "x" }],
    ["a nested name", { app_metadata: { supatype_studio: "write" } }],
  ])("accepts %s", (_what, extra) => {
    expect(verifyToken(tokenWith(extra), SECRET)?.sub).toBe("mallory")
  })
})

describe("a reserved claim on the running server", () => {
  let server: RealtimeServer
  let port = 0
  let adminPort = 0
  const peers: Peer[] = []
  const open = async (token?: string): Promise<Peer> => {
    const peer = await connect(port, token)
    peers.push(peer)
    return peer
  }

  beforeAll(async () => {
    server = new RealtimeServer(testEnv(ANY_PORT, { adminPort: ANY_PORT }), { channelDb: undeclaredChannels() })
    await server.start()
    port = server.port
    adminPort = server.adminPort ?? 0
  })

  afterAll(async () => {
    for (const peer of peers) peer.close()
    await server.stop()
  })

  const refusedJoin = async (peer: Peer): Promise<void> => {
    peer.send({ type: "subscribe", channel: "room" })
    await peer.next(isSystem("error", "authenticate before subscribing"))
  }

  it("does not authenticate a socket that connects with one in the URL", async () => {
    await refusedJoin(await open(studio))
  })

  it("does not authenticate a socket that connects with one in the Authorization header", async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers: { Authorization: `Bearer ${studio}` } })
    const first = await new Promise<string>((resolve, reject) => {
      ws.once("message", (data) => resolve(String(data)))
      ws.once("error", reject)
    })
    ws.close()
    expect(first).toContain("send auth message")
  })

  it("refuses one sent in an auth message", async () => {
    const peer = await open()
    peer.send({ type: "auth", token: studio })
    await peer.next(isSystem("error", "invalid token"))
    await refusedJoin(peer)
  })

  it("refuses one sent to replace a normal token", async () => {
    const peer = await open(userToken("alice"))
    peer.send({ type: "auth", token: studio })
    await peer.next(isSystem("error", "invalid token"))
    await subscribe(peer, "room")
  })

  it("still joins a normal token, at connect and by auth message", async () => {
    await subscribe(await open(userToken("alice")), "room")
    const later = await open()
    later.send({ type: "auth", token: userToken("bob") })
    await later.next(isSystem("ok", "authenticated"))
    await subscribe(later, "room")
  })

  /** The status only: the stream stays open, so its body is cancelled rather than read. */
  const adminStatus = async (path: string, headers: Record<string, string>): Promise<number> => {
    const res = await fetch(`http://127.0.0.1:${adminPort}${path}`, { headers })
    await res.body?.cancel()
    return res.status
  }

  it("refuses one as the admin API's bearer", async () => {
    const token = tokenWith({ supatype_studio: "write" }, "service_role")
    expect(await adminStatus("/admin/v1/channels", { Authorization: `Bearer ${token}` })).toBe(401)
  })

  it("refuses one as the viewer of the admin stream", async () => {
    const headers = { Authorization: `Bearer ${serviceToken()}`, "X-Supatype-Viewer-Authorization": `Bearer ${studio}` }
    expect(await adminStatus("/admin/v1/stream?view=viewer", headers)).toBe(400)
  })
})
