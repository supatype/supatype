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
