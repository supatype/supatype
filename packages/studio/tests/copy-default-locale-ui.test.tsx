// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { LocaleContext, type LocaleState } from "../src/hooks/useLocale.js"
import { CopyDefaultLocale } from "../src/components/CopyDefaultLocale.js"
import { BlocksWidget } from "../src/widgets/BlocksWidget.js"
import { act, button, findButton, isolateEachTest, mount, testClient, testField } from "./support.js"

isolateEachTest()

const TITLE = testField({ name: "title", label: "Title", localized: true })
const COPY = "Copy from default language"

function locale(current: string, codes = ["en", "de"]): LocaleState {
  return { currentLocale: current, defaultLocale: "en", locales: codes.map((code) => ({ code, label: code })), setLocale: () => {} }
}

async function show(state: LocaleState, data: Record<string, unknown>, onCopy: (d: Record<string, unknown>) => void): Promise<HTMLElement> {
  const view = await mount(
    <LocaleContext.Provider value={state}>
      <CopyDefaultLocale what="this record" target={{ fields: [TITLE], data, onCopy }} />
    </LocaleContext.Provider>,
  )
  return view.container
}

describe("Copy from default language", () => {
  it("is hidden in the default language and in a project with one language", async () => {
    expect(findButton(await show(locale("en"), { title: { en: "Home" } }, () => {}), COPY)).toBeUndefined()
    expect(findButton(await show(locale("de", ["en"]), { title: { en: "Home" } }, () => {}), COPY)).toBeUndefined()
  })

  it("is hidden when there is nothing to copy", async () => {
    expect(findButton(await show(locale("de"), { title: { en: "" } }, () => {}), COPY)).toBeUndefined()
  })

  it("copies at once into an empty language, without asking", async () => {
    const onCopy = vi.fn()
    const container = await show(locale("de"), { title: { en: "Home" } }, onCopy)
    await act(() => { button(container, COPY).click() })
    expect(onCopy).toHaveBeenCalledWith({ title: { en: "Home", de: "Home" } })
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
  })

  it("never copies on its own: nothing is written until the button is pressed", async () => {
    const onCopy = vi.fn()
    await show(locale("de"), { title: { en: "Home" } }, onCopy)
    expect(onCopy).not.toHaveBeenCalled()
  })

  it("asks before replacing, names the field, and writes only on Replace", async () => {
    const onCopy = vi.fn()
    const container = await show(locale("de"), { title: { en: "Home", de: "Startseite" } }, onCopy)
    await act(() => { button(container, COPY).click() })
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!
    expect(dialog.textContent).toContain("Title")
    expect(onCopy).not.toHaveBeenCalled()
    await act(() => { button(dialog, "Cancel").click() })
    expect(onCopy).not.toHaveBeenCalled()
    await act(() => { button(container, COPY).click() })
    await act(() => { button(document.querySelector<HTMLElement>('[role="alertdialog"]')!, "Replace").click() })
    expect(onCopy).toHaveBeenCalledWith({ title: { en: "Home", de: "Home" } })
  })
})

describe("Copy from default language on a block", () => {
  const hero = { name: "hero", label: "Hero", fields: [testField({ name: "heading", label: "Heading", localized: true }), testField({ name: "slug" })] }
  const config = testField({ name: "body", widget: "blocks", options: { blockTypes: [hero] } })

  it("copies only that block's localised fields, in one write", async () => {
    const onChange = vi.fn()
    const view = await mount(
      <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000" })}>
        <LocaleContext.Provider value={locale("de")}>
          <BlocksWidget config={config} value={[{ type: "hero", data: { heading: { en: "Hi" }, slug: "x" } }]} onChange={onChange} readOnly={false} currentLocale="de" defaultLocale="en" />
        </LocaleContext.Provider>
      </AdminClientContext.Provider>,
    )
    await act(() => { view.container.querySelector<HTMLButtonElement>('[data-ui="disclosure-button"]')?.click() })
    await act(() => { button(view.container, COPY).click() })
    expect(onChange).toHaveBeenCalledWith([{ type: "hero", data: { heading: { en: "Hi", de: "Hi" }, slug: "x" } }])
  })
})
