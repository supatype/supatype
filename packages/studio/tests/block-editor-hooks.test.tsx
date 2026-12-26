// @vitest-environment jsdom
import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useBlockEditor } from "../src/widgets/BlocksWidget.js"
import { act, isolateEachTest, mount, testField } from "./support.js"

isolateEachTest()

const CONFIG = testField({ name: "body", widget: "blocks", options: { blockTypes: [{ name: "note", label: "Note", fields: [] }] } })

/** Reads the depth `useBlockEditor` settles on, for a list whose depth the caller may or may not know. */
function Depth({ override }: { override: number | undefined }): React.ReactElement {
  const editor = useBlockEditor({ config: CONFIG, value: [], onChange: () => {}, readOnly: false }, override)
  return <span data-depth>{editor.depth}</span>
}

afterEach(() => { vi.restoreAllMocks() })

describe("useBlockEditor", () => {
  it("calls the same hooks whether or not the caller knows the depth", async () => {
    const complaints = vi.spyOn(console, "error").mockImplementation(() => {})
    const view = await mount(<Depth override={undefined} />)
    const depth = (): string | null | undefined => view.container.querySelector("[data-depth]")?.textContent
    expect(depth()).toBe("1")
    await act(() => { view.root.render(<Depth override={3} />) })
    expect(depth()).toBe("3")
    await act(() => { view.root.render(<Depth override={undefined} />) })
    expect(depth()).toBe("1")
    const orderWarnings = complaints.mock.calls.filter((call) => String(call[0]).includes("order of Hooks"))
    expect(orderWarnings).toEqual([])
  })
})

/** Hands the editor of a blocks field of `value` to the test, and what it wrote. */
async function editorOf(value: unknown[], onChange: (v: unknown) => void): Promise<{ current: ReturnType<typeof useBlockEditor> | null }> {
  const held: { current: ReturnType<typeof useBlockEditor> | null } = { current: null }
  function Holder(): null {
    held.current = useBlockEditor({ config: CONFIG, value, onChange, readOnly: false })
    return null
  }
  await mount(<Holder />)
  return held
}

describe("useBlockEditor positions", () => {
  const note = (text: string): { type: string; data: Record<string, unknown> } => ({ type: "note", data: { text } })
  const blocks = [note("a"), note("b"), note("c")]

  it("inserts at a position and selects what it inserted", async () => {
    const onChange = vi.fn()
    const held = await editorOf(blocks, onChange)
    await act(() => { held.current?.insert("note", 1) })
    expect(onChange.mock.calls[0]?.[0]).toEqual([note("a"), { type: "note", data: {} }, note("b"), note("c")])
    expect(held.current?.expandedIndex).toBe(1)
  })

  it("relocates a block into a gap and selects it where it landed", async () => {
    const onChange = vi.fn()
    const held = await editorOf(blocks, onChange)
    await act(() => { held.current?.relocate(0, 3) })
    expect(onChange.mock.calls[0]?.[0]).toEqual([note("b"), note("c"), note("a")])
    expect(held.current?.expandedIndex).toBe(2)
  })

  it("keeps the selected block selected when an earlier one is removed", async () => {
    const held = await editorOf(blocks, () => {})
    await act(() => { held.current?.setExpandedIndex(2) })
    await act(() => { held.current?.remove(0) })
    expect(held.current?.expandedIndex).toBe(1)
  })
})
