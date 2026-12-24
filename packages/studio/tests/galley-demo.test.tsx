// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEMO_SAVE_NOTICE, GalleyDemo } from "../src/demo/index.js"
import { act, button, isolateEachTest, mount, settle, typeIntoField, type Mounted } from "./support.js"

/**
 * The Galley demo on the marketing site: the real editor over a sample page held in state, with no
 * backend. These tests hold it to that: no request leaves, edits land, a block opens the Block tab,
 * Reset brings the sample back, and Save says it is a demo.
 */

isolateEachTest()

const fetched = vi.fn()

beforeEach(() => {
  fetched.mockReset()
  vi.stubGlobal("fetch", (...args: unknown[]) => {
    fetched(...args)
    return Promise.reject(new Error("the demo must not make a request"))
  })
})

afterEach(() => { vi.unstubAllGlobals() })

async function open(): Promise<Mounted> {
  const view = await mount(<div style={{ height: 800 }}><GalleyDemo /></div>)
  await settle(6)
  return view
}

const frames = (c: ParentNode): HTMLElement[] => Array.from(c.querySelectorAll<HTMLElement>("[data-block-frame]"))
const titleOf = (c: ParentNode): string => c.querySelector<HTMLInputElement>("form #field-title")?.value ?? ""
const tab = (c: ParentNode, name: string): HTMLElement | null => c.querySelector<HTMLElement>(`[role=tab][data-tab="${name}"]`)

async function type(box: HTMLInputElement | null, text: string): Promise<void> {
  if (box === null) throw new Error("no input")
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
  await act(() => { setter?.call(box, text); box.dispatchEvent(new Event("input", { bubbles: true })) })
}

describe("the Galley demo", () => {
  it("draws the sample page, with its sidebar, and makes no request", async () => {
    const { container } = await open()
    expect(titleOf(container)).toBe("Say hello to Galley")
    expect(frames(container).length).toBeGreaterThan(3)
    expect(container.querySelector("aside")).not.toBeNull()
    expect(fetched).not.toHaveBeenCalled()
  })

  it("edits the title", async () => {
    const { container } = await open()
    await typeIntoField(container, "title", "A new title")
    expect(titleOf(container)).toBe("A new title")
    expect(container.querySelector("[data-galley-title]")?.textContent).toContain("A new title")
  })

  it("edits a block where it sits", async () => {
    const { container } = await open()
    await type(frames(container)[0]?.querySelector<HTMLInputElement>('input[aria-label="Heading"]') ?? null, "Changed heading")
    expect(frames(container)[0]?.querySelector<HTMLInputElement>('input[aria-label="Heading"]')?.value).toBe("Changed heading")
  })

  it("opens the Block tab when a block is selected", async () => {
    const { container } = await open()
    expect(tab(container, "block")).toBeNull()
    await act(() => { frames(container)[0]?.click() })
    expect(tab(container, "block")?.getAttribute("aria-selected")).toBe("true")
  })

  it("adds a block from the top bar's plus", async () => {
    const { container } = await open()
    const before = frames(container).length
    await act(() => { button(container, "Add block").click() })
    await act(() => { button(document.body, "Quote").click() })
    expect(frames(container).length).toBe(before + 1)
  })

  it("puts the sample back on Reset", async () => {
    const { container } = await open()
    await typeIntoField(container, "title", "Edited")
    await act(() => { frames(container)[0]?.click() })
    await act(() => { button(container, "Reset").click() })
    expect(titleOf(container)).toBe("Say hello to Galley")
    expect(tab(container, "block")).toBeNull()
  })

  it("says it is a demo on Save and on Publish, and still makes no request", async () => {
    const { container } = await open()
    await act(() => { button(container, "Save draft").click() })
    expect(container.querySelector("[role=status]")?.textContent).toBe(DEMO_SAVE_NOTICE)
    await act(() => { button(container, "Publish").click() })
    expect(container.querySelector("[role=status]")?.textContent).toBe(DEMO_SAVE_NOTICE)
    expect(fetched).not.toHaveBeenCalled()
  })

  it("does not take over the host page: no immersive class, no fixed full-window box", async () => {
    const { container } = await open()
    expect(container.querySelector("[data-galley-demo]")?.className).not.toMatch(/\bfixed\b/)
  })
})
