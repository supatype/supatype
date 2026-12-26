// @vitest-environment jsdom
import React from "react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { FullAccessBadge, ElevatedModeBanner, ElevatedNoticeProvider, useShowsProjectRows } from "../src/components/ElevatedModeBanner.js"
import { ImmersiveMenu } from "../src/components/ImmersiveMenu.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { ImmersiveProvider, useImmersive, useImmersiveMenu } from "../src/hooks/useImmersive.js"
import { act, isolateEachTest, mount, settle, testClient, testConfig, testModel } from "./support.js"

/**
 * Galley is full screen, so Studio's main menu is hidden; its logo button slides the same menu in
 * over the page, and Escape or a click outside closes it. The full access notice becomes a badge.
 */

isolateEachTest()

function FullScreen({ on = true }: { on?: boolean }): React.ReactElement {
  useImmersive(on)
  const { open, setOpen } = useImmersiveMenu()
  return <button type="button" onClick={() => { setOpen(!open) }}>logo</button>
}

async function show(on = true): Promise<HTMLElement> {
  const { container } = await mount(
    <MemoryRouter>
      <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000" })}>
        <ImmersiveProvider>
          <FullScreen on={on} />
          <ImmersiveMenu sidebar={{ config: testConfig(), drawer: true }} />
        </ImmersiveProvider>
      </AdminClientContext.Provider>
    </MemoryRouter>,
  )
  return container
}

const menu = (): Element | null => document.querySelector("[aria-label='Studio navigation']")
const press = (el: Element | null): Promise<void> => act(() => {
  if (!(el instanceof HTMLElement)) throw new Error("nothing to press")
  el.click()
})

describe("the menu over a full screen view", () => {
  it("opens from the logo button and closes on a click outside it", async () => {
    const container = await show()
    expect(menu()).toBeNull()
    await press(container.querySelector("button"))
    expect(menu()).not.toBeNull()
    await press(document.querySelector("[data-immersive-scrim]"))
    expect(menu()).toBeNull()
  })

  it("closes on Escape", async () => {
    const container = await show()
    await press(container.querySelector("button"))
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })) })
    expect(menu()).toBeNull()
  })

  it("draws nothing outside a full screen view", async () => {
    const container = await show(false)
    await press(container.querySelector("button"))
    expect(menu()).toBeNull()
  })
})

const MODELS = testConfig({ models: [testModel(), testModel({ name: "talk", label: "Talk", labelPlural: "Talks", tableName: "talks" })] })

function Where(): React.ReactElement {
  return <output data-where>{useLocation().pathname}</output>
}

async function showOnRecord(): Promise<HTMLElement> {
  const { container } = await mount(
    <MemoryRouter initialEntries={["/models/post/1"]}>
      <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000" })}>
        <AdminConfigContext.Provider value={MODELS}>
          <ImmersiveProvider>
            <FullScreen />
            <Where />
            <ImmersiveMenu sidebar={{ config: MODELS, drawer: true }} />
          </ImmersiveProvider>
        </AdminConfigContext.Provider>
      </AdminClientContext.Provider>
    </MemoryRouter>,
  )
  return container
}

const modelList = (): HTMLElement | null => document.querySelector("[data-section-panel]")

describe("the model list over a full screen view", () => {
  it("opens beside the menu, with the record's model marked", async () => {
    const container = await showOnRecord()
    expect(modelList()).toBeNull()
    await press(container.querySelector("button"))
    const list = modelList()
    expect(list?.parentElement?.className).toContain("fixed")
    expect(list?.parentElement?.querySelector("[aria-label='Studio navigation']")).not.toBeNull()
    expect(list?.querySelector("[aria-current=page]")?.textContent).toBe("Posts")
  })

  it("goes to the model picked and closes", async () => {
    const container = await showOnRecord()
    await press(container.querySelector("button"))
    await press([...(modelList()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Talks") ?? null)
    expect(container.querySelector("[data-where]")?.textContent).toBe("/models/talk")
    expect(menu()).toBeNull()
    expect(modelList()).toBeNull()
  })
})

function Rows(): null {
  useShowsProjectRows()
  return null
}

describe("the full access notice", () => {
  async function notice(immersive: boolean): Promise<HTMLElement> {
    vi.stubGlobal("fetch", async () => Response.json({ role: "admin", mode: "elevated", canElevate: true, permissions: { read: true } }))
    const { container } = await mount(
      <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
        <ImmersiveProvider>
          <ElevatedNoticeProvider>
            <Rows />
            <FullScreen on={immersive} />
            <ElevatedModeBanner />
            <FullAccessBadge />
          </ElevatedNoticeProvider>
        </ImmersiveProvider>
      </AdminClientContext.Provider>,
    )
    await settle(8)
    return container
  }

  it("is a small badge instead of the banner in a full screen view", async () => {
    const container = await notice(true)
    expect(container.querySelector("[data-full-access]")?.textContent).toBe("Full access")
    expect(container.querySelector("[role=status]")).toBeNull()
  })

  it("stays the banner elsewhere", async () => {
    const container = await notice(false)
    expect(container.querySelector("[role=status]")?.textContent).toContain("Row Level Security")
  })
})
