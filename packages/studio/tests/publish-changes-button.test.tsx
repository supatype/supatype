// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { PublishChangesButton, type PublishChangesButtonProps } from "../src/components/PublishChangesButton.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { LocaleContext } from "../src/hooks/useLocale.js"
import { WAITING_REFRESH_DELAY_MS } from "../src/hooks/useWaitingChanges.js"
import { createDraft } from "../src/lib/publishing.js"
import { act, advance, button, click, findButton, isolateEachTest, mount, settle, testConfig, type Mounted } from "./support.js"
import { CLIENT, draftModel, live, PAGE, serveVersions, version, type Served } from "./support-waiting.js"

isolateEachTest()

const CONFIG = testConfig({ models: [draftModel(), PAGE] })
const LOCALE = { currentLocale: "en", defaultLocale: "en", locales: [{ code: "en", label: "English" }], setLocale: () => undefined }

const THREE = (): Served => ({
  tables: { posts_versions: [version("first", 2), live("first", 1), version("second", 1)], pages_versions: [version("home", 1)] },
})

const tree = (props: PublishChangesButtonProps): React.ReactElement => (
  <MemoryRouter>
    <AdminConfigContext.Provider value={CONFIG}>
      <AdminClientContext.Provider value={CLIENT}>
        <LocaleContext.Provider value={LOCALE}>
          <PublishChangesButton {...props} />
        </LocaleContext.Provider>
      </AdminClientContext.Provider>
    </AdminConfigContext.Provider>
  </MemoryRouter>
)

async function show(props: PublishChangesButtonProps = {}): Promise<Mounted> {
  const view = await mount(tree(props))
  await settle(8)
  return view
}

const dialog = (): HTMLElement | null => document.body.querySelector("[role=\"dialog\"]")
const text = (): string => document.body.textContent ?? ""
const main = (label: string): HTMLButtonElement => button(dialog() ?? document.body, label)
const boxes = (): HTMLInputElement[] => [...document.body.querySelectorAll<HTMLInputElement>("input[type=\"checkbox\"]")]

describe("the Publish changes button", () => {
  it("counts what is waiting, and says one change in the singular", async () => {
    serveVersions(THREE())
    const { container } = await show()
    expect(container.textContent).toBe("Publish 3 changes")
    serveVersions({ tables: { posts_versions: [version("only", 1)], pages_versions: [] } })
    await act(() => { window.dispatchEvent(new Event("focus")) })
    await settle(8)
    expect(container.textContent).toBe("Publish 1 change")
  })

  it("tells the host which models have an edit waiting, and when none does", async () => {
    serveVersions(THREE())
    const onWaiting = vi.fn()
    await show({ onWaiting })
    expect(onWaiting.mock.calls).toEqual([[["page", "post"]]])
    serveVersions({ tables: { posts_versions: [], pages_versions: [] } })
    await act(() => { window.dispatchEvent(new Event("focus")) })
    await settle(8)
    expect(onWaiting).toHaveBeenLastCalledWith([])
    expect(onWaiting).toHaveBeenCalledTimes(2)
  })

  it("draws nothing when nothing is waiting", async () => {
    serveVersions({ tables: { posts_versions: [live("done", 1)], pages_versions: [] } })
    expect((await show()).container.textContent).toBe("")
  })

  it.each([
    ["may not write content", { seesDrafts: true, write: false }],
    ["does not see unpublished work", { seesDrafts: false, write: true }],
  ])("is not offered to someone who %s", async (_who, role) => {
    const sent = serveVersions({ ...THREE(), role })
    expect((await show()).container.textContent).toBe("")
    expect(sent.reads).toEqual([])
  })

  it("lists each change under its model, all ticked, with what is new marked", async () => {
    serveVersions(THREE())
    await show()
    await click(main("Publish 3 changes"), 8)
    expect([...document.body.querySelectorAll("section")].map((s) => s.getAttribute("aria-label"))).toEqual(["Post", "Page"])
    expect(boxes().map((b) => b.checked)).toEqual([true, true, true])
    expect(text()).toContain("first v2")
    expect(text()).toContain("Saved ")
    expect(document.body.querySelectorAll("[data-ui=\"badge\"]")).toHaveLength(2)
    expect(text()).toContain("Not on your site yet")
  })

  it("publishes only what is ticked, and is off with nothing ticked", async () => {
    const sent = serveVersions(THREE())
    await show()
    await click(main("Publish 3 changes"), 8)
    for (const box of boxes()) await click(box)
    expect(main("Publish 0 changes").disabled).toBe(true)
    await click(boxes()[0])
    await click(main("Publish 1 change"), 8)
    expect(sent.publishes.map((p) => p["record_id"])).toEqual(["first"])
  })

  it("offers only Close once nothing is left to publish", async () => {
    serveVersions({ tables: { posts_versions: [version("first", 2), live("first", 1)] } })
    await show()
    await click(main("Publish 1 change"), 8)
    await click(main("Publish 1 change"), 8)
    expect(text()).toContain("1 change published.")
    expect([...document.body.querySelectorAll("[role=dialog] button")].map((b) => b.textContent)).toEqual(["Close"])
  })

  it("keeps a refused one with its reason, and says how many went out", async () => {
    const served = { ...THREE(), refusals: { second: "permission denied for table posts" } }
    const sent = serveVersions(served)
    const onPublished = vi.fn()
    await show({ onPublished })
    await click(main("Publish 3 changes"), 8)
    // What the next read finds once the other two are live.
    served.tables = { posts_versions: [version("second", 1)], pages_versions: [] }
    await click(main("Publish 3 changes"), 8)
    expect(sent.publishes).toHaveLength(3)
    expect(text()).toContain("2 changes published. 1 change could not be published.")
    expect(boxes()).toHaveLength(1)
    expect(dialog()?.querySelector("[role=\"alert\"]")?.textContent).toBe("You do not have permission to make this change.")
    expect(onPublished).toHaveBeenCalledTimes(1)
  })

  it("keeps the outcome of a publish whose dialog was closed midway", async () => {
    let finish = (): void => undefined
    const served: Served = { ...THREE(), refusals: { home: "permission denied" }, gate: new Promise((resolve) => { finish = resolve }) }
    serveVersions(served)
    const { container } = await show()
    await click(main("Publish 3 changes"), 8)
    await click(main("Publish 3 changes"), 8)
    await click(main("Close"))
    expect(dialog()).toBeNull()
    expect(findButton(container, "Publishing...")).toBeDefined()
    served.tables = { posts_versions: [], pages_versions: [version("home", 1)] }
    await act(() => { finish() })
    await settle(8)
    expect(container.textContent).toContain("2 changes published. 1 change could not be published.")
    expect(findButton(container, "Publish 1 change")).toBeDefined()
  })

  it("closes with Escape and gives the button the keyboard back", async () => {
    serveVersions(THREE())
    const { container } = await show()
    await click(main("Publish 3 changes"), 8)
    expect(document.activeElement?.textContent).toBe("Close")
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })) })
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(button(container, "Publish 3 changes"))
  })

  it("opens a record where the host says", async () => {
    serveVersions(THREE())
    const onOpen = vi.fn()
    await show({ onOpen })
    await click(main("Publish 3 changes"), 8)
    await click(button(document.body, "Open home v1"))
    expect(onOpen).toHaveBeenCalledWith("/models/page/home")
    expect(dialog()).toBeNull()
  })

  it("reads again after a save in this Studio, and when the host says so", async () => {
    const served: Served = { tables: { posts_versions: [], pages_versions: [] } }
    serveVersions(served)
    const view = await show({ refreshKey: 1 })
    served.tables = { posts_versions: [version("a", 1)], pages_versions: [] }
    await act(async () => { await createDraft(CLIENT, draftModel(), "a", {}) })
    await advance(WAITING_REFRESH_DELAY_MS)
    await settle(8)
    expect(view.container.textContent).toBe("Publish 1 change")
    served.tables = { posts_versions: [version("a", 1), version("b", 1)], pages_versions: [] }
    await act(() => { view.root.render(tree({ refreshKey: 2 })) })
    await settle(8)
    expect(view.container.textContent).toBe("Publish 2 changes")
  })

  it("shows the error, with a way to try again, when nothing can be read", async () => {
    serveVersions({ tables: {} })
    const { container } = await show()
    await click(button(container, "Publish changes"), 8)
    expect(text()).toContain("permission denied")
  })
})
