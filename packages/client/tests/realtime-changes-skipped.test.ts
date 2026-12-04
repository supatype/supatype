/**
 * Changes the server could not deliver.
 *
 * The realtime service gives up on a read of its replication slot that keeps failing and moves
 * past what was waiting there. It then sends each channel that receives rows a `system` frame with
 * status `ok` and the code `changes_skipped`. The channel is still joined, so its status does not
 * change; the app hears of it through `onChangesSkipped` and reads its data again.
 */

import { describe, it, expect, afterEach } from "vitest"
import type { ChannelStatus } from "../src/realtime.js"
import { simulateServerMessage, ackNewestJoin } from "./helpers/mock-websocket.js"
import { createSocketSwapHarness, type SocketSwapHarness } from "./helpers/socket-swap.js"

let harness: SocketSwapHarness

afterEach(() => harness.restore())

function skipNotice(channel: string): void {
  simulateServerMessage(harness.socket(), { type: "system", status: "ok", code: "changes_skipped", message: "changes were skipped", channel })
}

async function joined(): Promise<{ statuses: ChannelStatus[]; skipped: string[] }> {
  harness = createSocketSwapHarness()
  const statuses: ChannelStatus[] = []
  const skipped: string[] = []
  harness.realtime
    .channel("notes")
    .on("postgres_changes", { event: "*", table: "note" }, () => {})
    .onChangesSkipped(() => skipped.push("notes"))
    .subscribe((status) => statuses.push(status))
  harness.realtime
    .channel("tasks")
    .on("postgres_changes", { event: "*", table: "task" }, () => {})
    .onChangesSkipped(() => skipped.push("tasks"))
    .subscribe()
  await harness.settle()
  simulateServerMessage(harness.socket(), { type: "system", status: "ok", message: "authenticated", features: ["changes_skipped"] })
  ackNewestJoin(harness.socket(), "notes")
  ackNewestJoin(harness.socket(), "tasks")
  return { statuses, skipped }
}

describe("a changes_skipped notice", () => {
  it("reaches the listeners of the channel it names and no other, and leaves it SUBSCRIBED", async () => {
    const { skipped, statuses } = await joined()
    skipNotice("notes")
    expect(skipped).toEqual(["notes"])
    expect(statuses).toEqual(["SUBSCRIBED"])
  })

  it("is ignored for a channel this client does not hold", async () => {
    const { skipped } = await joined()
    skipNotice("elsewhere")
    expect(skipped).toEqual([])
  })
})
