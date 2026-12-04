import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { RealtimeServer } from "../src/server.js"
import { ReplicationListener, type SkippedChanges } from "../src/replication.js"
import type { ServerMessage, SystemMessage } from "../src/types.js"
import { connect, settle, subscribe, ANY_PORT, testEnv, userToken, type Peer } from "./fixtures/socket.js"
import { undeclaredChannels } from "./fixtures/fake-channel-db.js"

/**
 * Subscribers are told when changes were skipped.
 *
 * A read of the slot that keeps failing is given up on, and the slot is moved past what was waiting
 * in it (`replication-unreadable.test.ts`). The rows a subscriber holds may then be stale with
 * nothing on the wire to say so. Each channel that receives row changes gets one `system` frame,
 * status `ok` with the code `changes_skipped`, so a client can read its table again. It is not an
 * error: the channel is still joined, and a client that predates the code ignores the frame.
 */

const isSkipNotice = (m: ServerMessage): m is SystemMessage => m.type === "system" && m.code === "changes_skipped"

describe("changes the slot was moved past", () => {
  let server: RealtimeServer
  let reportSkip: ((range: SkippedChanges) => void) | undefined
  const peers: Peer[] = []
  const open = async (): Promise<Peer> => {
    const peer = await connect(server.port, userToken("subscriber"))
    peers.push(peer)
    return peer
  }

  beforeAll(async () => {
    // Replication never connects here, so a join is accepted without asking a database anything.
    vi.spyOn(ReplicationListener.prototype, "onChangesSkipped").mockImplementation((callback) => {
      reportSkip = callback
    })
    server = new RealtimeServer(testEnv(ANY_PORT), { channelDb: undeclaredChannels() })
    await server.start()
  })

  afterAll(async () => {
    for (const peer of peers) peer.close()
    await server.stop()
    vi.restoreAllMocks()
  })

  it("announces the feature on a socket's first frame", async () => {
    const peer = await open()
    const first = peer.frames[0]
    expect(first?.type === "system" ? first.features : undefined).toContain("changes_skipped")
  })

  it("tells each channel that receives rows, once, and leaves it joined", async () => {
    const peer = await open()
    await subscribe(peer, "notes", { table: "note" })
    await subscribe(peer, "tasks", { table: "task" })

    expect(reportSkip, "the server listens for skipped changes").toBeDefined()
    reportSkip?.({ from: "0/100", to: "0/900" })
    await settle(peer)

    const notices = peer.frames.filter(isSkipNotice).map(({ channel, status }) => ({ channel, status }))
    expect(notices).toHaveLength(2)
    expect(notices).toEqual(
      expect.arrayContaining([
        { channel: "notes", status: "ok" },
        { channel: "tasks", status: "ok" },
      ]),
    )
  })

  it("says nothing to a channel that asked for no row changes", async () => {
    const peer = await open()
    await subscribe(peer, "lobby", { changes: false })

    reportSkip?.({ from: "0/100", to: "0/900" })
    await settle(peer)

    expect(peer.frames.filter(isSkipNotice)).toEqual([])
  })
})
