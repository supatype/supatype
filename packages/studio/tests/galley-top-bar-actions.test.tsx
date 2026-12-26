// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, describe, expect, it, vi } from "vitest"
import { FormGalley } from "./support-galley.js"
import { button, chooseFromRecordMenu } from "./support.js"

/**
 * Save, Duplicate and Delete are the top bar's: Save is the shared `Button`, which marks itself
 * `data-ui="button"`, and the other two are in the record's menu.
 */

let root: Root | null = null
let container: HTMLElement

afterEach(() => {
  act(() => root?.unmount())
  root = null
  container?.remove()
})

interface Handlers { onSave: () => void; onDuplicate: () => void; onDelete: () => void }

function renderBar({ onSave, onDuplicate, onDelete }: Handlers, saving = false, savedAt: number | null = null): void {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => {
    root!.render(<FormGalley bar={{ views: null, onSave, saving, savedAt }} sidebar={{ metaFields: [], onDuplicate, onDelete }} />)
  })
}

const handlers = () => ({ onSave: vi.fn(), onDuplicate: vi.fn(), onDelete: vi.fn() })

describe("the top bar's actions", () => {
  it("each calls its handler", async () => {
    const spies = handlers()
    renderBar(spies)
    const save = button(container, "Save")
    expect(save.dataset["ui"]).toBe("button")
    expect(save.className).not.toContain("st-btn")
    act(() => save.click())
    await chooseFromRecordMenu("Duplicate")
    await chooseFromRecordMenu("Delete")
    expect(spies.onSave).toHaveBeenCalledOnce()
    expect(spies.onDuplicate).toHaveBeenCalledOnce()
    expect(spies.onDelete).toHaveBeenCalledOnce()
  })

  it("holds Save while a save is in flight", () => {
    renderBar(handlers(), true)
    expect(button(container, "Saving...").disabled).toBe(true)
  })

  it("says Saved beside Save once a save has landed, and not before", () => {
    const spies = handlers()
    renderBar(spies)
    expect(container.querySelector("header [role=status]")).toBeNull()
    act(() => root?.unmount())
    container.remove()
    renderBar(spies, false, Date.now())
    expect(container.querySelector("header [role=status]")?.textContent).toBe("Saved")
  })
})
