// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { PublishSplitButton } from "../src/components/PublishMenu.js"
import { describePanel, shortPublishLabel, type PanelInput, type PanelModel } from "../src/lib/publish-panel.js"
import { act, button, isolateEachTest, mount, settle } from "./support.js"

/**
 * Galley's top bar has room for one word on its Publish button. The full wording, which names the
 * language, moves to the button's title and to the menu beside it.
 */

isolateEachTest()

const LIVE = "2026-12-01T09:00:00Z"

/** The panel of a record localized in English, never published unless told otherwise. */
function panel(over: Partial<PanelInput> = {}): PanelModel {
  return describePanel({ locales: ["en"], state: null, dirty: false, creating: true, editing: { code: "en", label: "English" }, labels: {}, ...over })
}

const changed = (): PanelModel =>
  panel({
    creating: false,
    dirty: true,
    state: { versions: [], newest: null, hasPendingDraft: false, locales: { en: "live" }, liveAt: { en: LIVE }, scheduledAt: {}, discardTo: null },
  })

const actions = () => ({ publish: vi.fn(), schedule: vi.fn(), cancelSchedule: vi.fn(), discard: vi.fn(), unpublish: vi.fn(), saveDraft: vi.fn(), viewChanges: vi.fn() })

describe("the short publish label", () => {
  it("is Publish for something not live yet, without the language", () => {
    expect(panel().primary.label).toBe("Publish in English")
    expect(shortPublishLabel(panel())).toBe("Publish")
  })

  it("is Update when changes to a live record are waiting", () => {
    expect(changed().primary.label).toBe("Publish changes in English")
    expect(shortPublishLabel(changed())).toBe("Update")
  })

  it("is Publish for a scheduled record, which publishing sends out now", () => {
    expect(shortPublishLabel({ ...changed(), status: "scheduled" })).toBe("Publish")
  })
})

describe("the compact Publish button", () => {
  async function open(shown: PanelModel, spies = actions()) {
    const { container } = await mount(<PublishSplitButton panel={shown} title="Home" busy={false} actions={spies} compact />)
    return { container, spies }
  }

  it("says the short word and keeps the full wording in its title", async () => {
    const { container } = await open(changed())
    expect(button(container, "Update").getAttribute("title")).toBe("Publish changes in English")
  })

  it("centres the word in its own half, with no inset for the caret", async () => {
    const { container } = await open(changed())
    expect(button(container, "Update").parentElement?.className).not.toContain("[&>*:first-child]:pl-11")
  })

  it("keeps the inset on the full-width pair, which centres its label on the whole control", async () => {
    const { container } = await mount(<PublishSplitButton panel={changed()} title="Home" busy={false} actions={actions()} />)
    expect(button(container, "Publish changes in English").parentElement?.className).toContain("[&>*:first-child]:pl-11")
  })

  it("offers the full wording in the menu, which publishes the language on screen", async () => {
    const { container, spies } = await open(changed())
    await act(() => { button(container, "More publishing actions").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })) })
    await settle()
    const item = [...document.body.querySelectorAll<HTMLElement>("[role=menuitem]")].find((i) => i.textContent === "Publish changes in English")
    await act(() => { item?.click() })
    expect(spies.publish).toHaveBeenCalledWith(["en"])
  })

  it("keeps the reason in the title when there is nothing to publish", async () => {
    const shown = { ...changed(), primary: { label: "Publish in English", disabled: true }, changed: false, note: "Live, no changes to publish." }
    const { container } = await open(shown)
    expect(button(container, "Publish").getAttribute("title")).toBe("Publish in English. Live, no changes to publish.")
  })
})
