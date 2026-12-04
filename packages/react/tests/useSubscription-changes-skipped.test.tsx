/**
 * `useSubscription` tells the component when the server skipped changes.
 *
 * The realtime service moves past changes it cannot read from the database and sends the channel a
 * `changes_skipped` notice. The hook hands changes to a callback and holds no rows, so it cannot
 * read anything again by itself: `onChangesSkipped` is where the component does, for example by
 * refetching its query. The subscription's status does not change.
 */

import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, create, type ReactTestRenderer } from "react-test-renderer"
import { simulateServerMessage, subscribedChannels } from "../../client/tests/helpers/mock-websocket.js"
import { createSocketSwapHarness, type SocketSwapHarness } from "../../client/tests/helpers/socket-swap.js"

// One client object for the whole test, as the provider gives: the hook re-joins when its client
// changes, and a new object on each render would make every re-render a re-join.
const shared = vi.hoisted(() => ({ harness: null as SocketSwapHarness | null, client: {} as { realtime?: unknown } }))

vi.mock("../src/context.js", () => ({
  useSupatype: () => shared.client,
}))

import { useSubscription, type UseSubscriptionResult } from "../src/useSubscription.js"

let renderer: ReactTestRenderer | null = null
let latest: UseSubscriptionResult | null = null

function Probe({ onChangesSkipped }: { onChangesSkipped: () => void }): null {
  latest = useSubscription("notes:team", { table: "notes", callback: () => undefined, onChangesSkipped })
  return null
}

afterEach(() => {
  act(() => renderer?.unmount())
  renderer = null
  latest = null
  shared.harness?.restore()
})

function skipNotice(harness: SocketSwapHarness): void {
  const channel = subscribedChannels(harness.socket())[0]
  act(() => {
    simulateServerMessage(harness.socket(), { type: "system", status: "ok", code: "changes_skipped", message: "changes were skipped", channel })
  })
}

describe("useSubscription's onChangesSkipped", () => {
  it("is called on the notice, with the newest callback, and the status stays as it was", async () => {
    const harness = createSocketSwapHarness()
    shared.harness = harness
    shared.client.realtime = harness.realtime
    const first = vi.fn()
    const second = vi.fn()
    act(() => {
      renderer = create(<Probe onChangesSkipped={first} />)
    })
    await act(() => harness.settle())
    act(() => harness.ackJoins())
    expect(latest?.status).toBe("SUBSCRIBED")

    // A new function on each render is the usual case; it must not need a re-join to take effect.
    act(() => renderer?.update(<Probe onChangesSkipped={second} />))
    skipNotice(harness)

    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
    expect(latest?.status).toBe("SUBSCRIBED")
  })
})
