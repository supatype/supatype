// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { useBulkAction, type BulkActionState } from "../../src/auto/table/use-bulk-action.js"
import { act, isolateEachTest, mount } from "./support.js"

/** The runner behind a table's bulk actions. */

isolateEachTest()

describe("useBulkAction", () => {
  it("keeps the identity of start when only the function it calls on success changes", async () => {
    const seen: BulkActionState[] = []
    const rows = [{ id: "1" }]
    function Probe({ onDone }: { onDone: () => void }): null {
      seen.push(useBulkAction(rows, onDone))
      return null
    }
    const view = await mount(<Probe onDone={() => undefined} />)
    await act(() => { view.root.render(<Probe onDone={() => undefined} />) })
    expect(seen.length).toBeGreaterThan(1)
    expect(seen.at(-1)?.start).toBe(seen[0]?.start)
  })

  it("calls the newest onDone, not the one it started with", async () => {
    const first = vi.fn()
    const second = vi.fn()
    const probe: { state: BulkActionState | null } = { state: null }
    function Probe({ onDone }: { onDone: () => void }): null {
      probe.state = useBulkAction([{ id: "1" }], onDone)
      return null
    }
    const view = await mount(<Probe onDone={first} />)
    await act(() => { view.root.render(<Probe onDone={second} />) })
    await act(async () => { await probe.state?.start({ label: "Go", run: () => undefined }) })
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })
})
