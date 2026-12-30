// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest"
import React from "react"
import { MemoryRouter } from "react-router-dom"
import * as studio from "../src/index.js"
import { SecondaryPanel } from "../src/components/SecondaryPanel.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { SectionPanelProvider } from "../src/hooks/useSectionPanel.js"
import { act, isolateEachTest, mount, testClient, testConfig } from "./support.js"

/** A host page's own list in the section panel, where Studio's sections have theirs. */

isolateEachTest()

const client = testClient({ url: "http://localhost" })
const onSelect = vi.fn()
const onNew = vi.fn()
beforeEach(() => { vi.clearAllMocks() })
const content: studio.SectionPanelContent = {
  title: "App builder", action: { label: "New", onClick: onNew }, empty: "No chats yet",
  items: [{ id: "a", label: "First", selected: true, onSelect: () => undefined }, { id: "b", label: "Second", selected: false, onSelect }],
}

let leave: () => void = () => undefined
function Page({ onClose, shown = content, open = true }: { onClose: () => void; shown?: studio.SectionPanelContent; open?: boolean }): React.ReactElement {
  const [here, setHere] = React.useState(true)
  leave = () => { setHere(false) }
  return (
    <MemoryRouter initialEntries={["/cloud/builder"]}>
      <AdminClientContext.Provider value={client}>
        <AdminConfigContext.Provider value={testConfig()}>
          <SectionPanelProvider>
            <SecondaryPanel open={open} onClose={onClose} />
            {here && <studio.SectionPanel content={shown} />}
          </SectionPanelProvider>
        </AdminConfigContext.Provider>
      </AdminClientContext.Provider>
    </MemoryRouter>
  )
}

const named = (container: HTMLElement, name: string): HTMLButtonElement | null => container.querySelector(`button[aria-label="${name}"]`)

describe("a section panel that closes to icons", () => {
  const shown = { ...content, icon: "message" }
  const page = (open: boolean): React.ReactElement => <Page onClose={() => undefined} shown={shown} open={open} />

  it("closes to a named icon for each entry, still picks and adds, and opens again", async () => {
    const { container } = await mount(page(false))
    await act(() => { named(container, "Close to icons")?.click() })
    expect(container.textContent).toBe("")
    expect(named(container, "First")?.getAttribute("aria-current")).toBe("true")
    expect(named(container, "Second")?.title).toBe("Second")
    await act(() => { named(container, "Second")?.click(); named(container, "New")?.click() })
    expect(onSelect).toHaveBeenCalledOnce()
    expect(onNew).toHaveBeenCalledOnce()
    await act(() => { named(container, "Open App builder")?.click() })
    expect(container.textContent).toContain("Second")
  })

  it("remembers the choice, and still shows names in the phone's overlay", async () => {
    const first = await mount(page(false))
    await act(() => { named(first.container, "Close to icons")?.click() })
    const second = await mount(page(false))
    expect(named(second.container, "Open App builder")).not.toBeNull()
    const phone = await mount(page(true))
    expect(phone.container.textContent).toContain("Second")
  })

  it("offers no close button without an icon to close to", async () => {
    const { container } = await mount(<Page onClose={() => undefined} />)
    expect(named(container, "Close to icons")).toBeNull()
  })
})

describe("SectionPanel", () => {
  it("lists the page's items while the page is shown, and closes the phone's overlay on a pick", async () => {
    const onClose = vi.fn()
    const { container } = await mount(<Page onClose={onClose} />)
    const buttons = [...container.querySelectorAll("button")]
    expect(buttons.map((b) => b.textContent)).toEqual(["New", "First", "Second"])
    expect(buttons[1]?.getAttribute("aria-current")).toBe("true")
    await act(() => { buttons[2]?.click(); buttons[0]?.click() })
    expect(onSelect).toHaveBeenCalledOnce()
    expect(onNew).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalledTimes(2)
    await act(() => { leave() })
    expect(container.textContent).not.toContain("Second")
  })
})
