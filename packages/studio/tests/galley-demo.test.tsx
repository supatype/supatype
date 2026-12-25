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

async function openDemo(): Promise<Mounted> {
  const view = await mount(<div style={{ height: 800 }}><GalleyDemo /></div>)
  await settle(6)
  return view
}

/** The demo on its block document, which most of these tests are about. */
async function open(): Promise<Mounted> {
  const view = await openDemo()
  await pick(view.container, "blocks")
  return view
}

async function pick(c: ParentNode, surface: string): Promise<void> {
  const choice = tab(c, surface)
  if (choice === null) throw new Error(`no "${surface}" choice`)
  await act(() => { choice.click() })
  await settle(6)
}

const pageFrame = (c: ParentNode): HTMLIFrameElement | null => c.querySelector<HTMLIFrameElement>("iframe[title='Your page']")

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
    expect(tab(container, "block")?.getAttribute("aria-selected")).toBe("false")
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
    expect(pageFrame(container)).not.toBeNull()
    await pick(container, "blocks")
    expect(titleOf(container)).toBe("Say hello to Galley")
    expect(tab(container, "block")?.getAttribute("aria-selected")).toBe("false")
  })

  it("offers Page, Blocks and Form, and opens on the site's page", async () => {
    const { container } = await openDemo()
    const list = container.querySelector("[role=tablist][aria-label='Editing view']")
    expect([...(list?.querySelectorAll("[role=tab]") ?? [])].map((t) => t.textContent)).toEqual(["Page", "Blocks", "Form"])
    expect(tab(container, "page")?.getAttribute("aria-selected")).toBe("true")
    expect(pageFrame(container)?.getAttribute("src")).toMatch(/demo-site\.html$/)
    expect(fetched).not.toHaveBeenCalled()
  })

  it("shows the block document on Blocks and every field on Form", async () => {
    const { container } = await openDemo()
    await pick(container, "blocks")
    expect(pageFrame(container)).toBeNull()
    expect(frames(container).length).toBeGreaterThan(3)
    // The image's address is not text to read: it once showed as the image block's heading.
    const texts = [...container.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-galley-document] input, [data-galley-document] textarea")].map((i) => i.value)
    expect(texts.filter((t) => /^(https?:|data:|\/)/.test(t))).toEqual([])
    await pick(container, "form")
    expect(container.querySelector("form #field-slug")).not.toBeNull()
    expect(fetched).not.toHaveBeenCalled()
  })

  it("says it is a demo on Save and on Publish, and still makes no request", async () => {
    const { container } = await open()
    await act(() => { button(container, "Save draft").click() })
    expect(container.querySelector("[role=status].absolute")?.textContent).toBe(DEMO_SAVE_NOTICE)
    await act(() => { button(container, "Publish").click() })
    expect(container.querySelector("[role=status].absolute")?.textContent).toBe(DEMO_SAVE_NOTICE)
    expect(fetched).not.toHaveBeenCalled()
  })

  const notice = (c: ParentNode): string | undefined => c.querySelector("[role=status].absolute")?.textContent ?? undefined

  async function menuItem(c: ParentNode, trigger: string, label: string): Promise<void> {
    await act(() => { button(c, trigger).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })) })
    await settle()
    const item = [...document.body.querySelectorAll<HTMLElement>("[role=menuitem]")].find((i) => i.textContent === label)
    if (item === undefined) throw new Error(`no menu item "${label}"`)
    await act(() => { item.click() })
  }

  it("shows the draft status in the top bar, the summary rows, Fields open and the other sections closed", async () => {
    const { container } = await open()
    expect(container.querySelector("[data-galley-status]")?.textContent).toBe("Draft")
    const rows = [...container.querySelectorAll("[data-summary-row]")].map((r) => r.getAttribute("data-summary-row"))
    expect(rows).toEqual(["Status", "Published at", "Link"])
    const sections = [...container.querySelectorAll("[data-sidebar-section]")]
    expect(sections.map((s) => s.getAttribute("data-sidebar-section"))).toEqual(["Fields", "Preview and sharing", "History", "Record info"])
    expect(sections.map((s) => s.querySelector("button")?.getAttribute("aria-expanded"))).toEqual(["true", "false", "false", "false"])
  })

  it.each(["Duplicate", "Delete"])("says it is a demo on %s in the record menu", async (label) => {
    const { container } = await open()
    await menuItem(container, "More actions", label)
    expect(notice(container)).toBe(DEMO_SAVE_NOTICE)
    expect(fetched).not.toHaveBeenCalled()
  })

  it.each(["Share a preview", "Version history"])("says it is a demo on %s", async (name) => {
    const { container } = await open()
    await act(() => { button(container, name).click() })
    expect(notice(container)).toBe(DEMO_SAVE_NOTICE)
    expect(fetched).not.toHaveBeenCalled()
  })

  it("does not take over the host page: no immersive class, no fixed full-window box", async () => {
    const { container } = await open()
    expect(container.querySelector("[data-galley-demo]")?.className).not.toMatch(/\bfixed\b/)
  })
})
