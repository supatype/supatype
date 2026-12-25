// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { BlocksWidget } from "../src/widgets/BlocksWidget.js"
import { act, button, isolateEachTest, mount, settle, testClient, testField } from "./support.js"

/**
 * The blocks field is one document: each block is a frame holding the block as it reads, with no
 * header bar. The selected block carries a toolbar naming its type, with icon buttons whose names a
 * screen reader says, and the block count sits on the row with Add block rather than floating beside
 * the first block.
 */

isolateEachTest()

const BLOCK_TYPES = [
  { name: "hero", label: "Hero", icon: "megaphone", fields: [] },
  { name: "prose", label: "Prose", icon: "text", fields: [] },
  { name: "speakers", label: "Speaker grid", icon: "users", fields: [] },
]

async function renderBlocks(onChange: (value: unknown) => void = () => {}): Promise<HTMLElement> {
  const config = testField({
    name: "body",
    widget: "blocks",
    options: { blockTypes: BLOCK_TYPES },
    validation: { maxItems: 20 },
  })
  const value = [{ type: "hero", data: {} }, { type: "prose", data: {} }, { type: "speakers", data: {} }]
  return (await mount(<BlocksWidget config={config} value={value} onChange={onChange} readOnly={false} />)).container
}

function frames(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>("[data-block-frame]"))
}

/** Selects the block at `index` the way a pointer does, and returns its frame. */
async function select(container: HTMLElement, index: number): Promise<HTMLElement> {
  const frame = frames(container)[index]
  if (!frame) throw new Error("no block rendered")
  await act(() => { frame.click() })
  return frame
}

describe("BlocksWidget", () => {
  it("draws each block as a frame with no header bar and no toolbar until it is selected", async () => {
    const container = await renderBlocks()
    expect(frames(container)).toHaveLength(3)
    expect(container.querySelector("[data-block-header]")).toBeNull()
    expect(container.querySelector("[data-block-toolbar]")).toBeNull()
  })

  it("shows the selected block's type with its icon in the toolbar, and only its label as text", async () => {
    const container = await renderBlocks()
    const frame = await select(container, 2)
    const type = frame.querySelector("[data-block-toolbar] [data-block-type]")
    expect(type?.textContent).toBe("Speaker grid")
    expect(type?.querySelector("svg")).not.toBeNull()
    expect(container.querySelectorAll("[data-block-toolbar]")).toHaveLength(1)
  })

  it("names every action for a screen reader and shows no letters for them", async () => {
    const container = await renderBlocks()
    const frame = await select(container, 0)
    const actions = Array.from(frame.querySelectorAll("[data-block-toolbar] button"))
    expect(actions.map((b) => b.getAttribute("aria-label"))).toEqual(["Move Hero up", "Move Hero down", "Duplicate Hero", "Delete Hero"])
    for (const b of actions) expect(b.textContent?.trim()).toBe("")
  })

  // The header was a clickable row with no button, so a block could not be opened from the keyboard.
  it("selects a block from the keyboard with Enter or Space on its frame", async () => {
    const container = await renderBlocks()
    const [first, second] = frames(container)
    expect(first?.getAttribute("tabindex")).toBe("0")
    await act(() => { first?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })) })
    expect(first?.hasAttribute("data-selected")).toBe(true)
    await act(() => { second?.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })) })
    expect(second?.hasAttribute("data-selected")).toBe(true)
    expect(first?.hasAttribute("data-selected")).toBe(false)
  })

  it("puts the block count on the row with Add block, not beside the first block", async () => {
    const container = await renderBlocks()
    const count = Array.from(container.querySelectorAll("span")).find((s) => s.textContent === "3 blocks (at most 20)")
    if (!count) throw new Error("no block count")
    const addRow = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Add block"))?.parentElement
    expect(addRow?.contains(count)).toBe(true)
  })

  it("duplicates a block with its named button", async () => {
    const onChange = vi.fn()
    const container = await renderBlocks(onChange)
    await select(container, 0)
    await act(() => { button(container, "Duplicate Hero").click() })
    const next: unknown = onChange.mock.calls[0]?.[0]
    const types = Array.isArray(next) ? next.map((b: unknown) => (typeof b === "object" && b !== null && "type" in b ? b.type : null)) : null
    expect(types).toEqual(["hero", "hero", "prose", "speakers"])
  })

  it("does not select the block again when its toolbar button is pressed", async () => {
    const onChange = vi.fn()
    const container = await renderBlocks(onChange)
    await select(container, 1)
    await act(() => { button(container, "Delete Prose").click() })
    expect(onChange).toHaveBeenCalledWith([{ type: "hero", data: {} }, { type: "speakers", data: {} }])
  })
})

const CARD_TYPES = [
  {
    name: "hero",
    label: "Hero",
    icon: "megaphone",
    preview: { title: "heading", subtitle: "tagline", media: "picture" },
    fields: [
      { name: "heading", localized: true },
      { name: "tagline" },
      { name: "picture", widget: "image" },
    ],
  },
  { name: "prose", label: "Prose", icon: "text", fields: [{ name: "body" }] },
]

/** A blocks field of `CARD_TYPES` holding `value`, read in `locale`. */
async function renderCards(value: unknown[], locale = "en"): Promise<HTMLElement> {
  // The image helper downloads the object first and shows its public URL when that is refused.
  vi.stubGlobal("fetch", async () => new Response("missing", { status: 404 }))
  const config = testField({ name: "body", widget: "blocks", options: { blockTypes: CARD_TYPES } })
  const client = testClient({ url: "http://localhost:8000/studio/proxy", token: "token" })
  const ui = (
    <AdminClientContext.Provider value={client}>
      <BlocksWidget config={config} value={value} onChange={() => {}} readOnly={false} currentLocale={locale} defaultLocale="en" />
    </AdminClientContext.Provider>
  )
  const { container } = await mount(ui)
  await settle()
  return container
}

const inputValue = (root: ParentNode, label: string): string | null => root.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)?.value ?? null

describe("BlocksWidget preview hints", () => {
  it("draws the hinted title field as the block's heading and the other fields beneath it", async () => {
    const container = await renderCards([{ type: "hero", data: { heading: { en: "Launch" }, tagline: "Ship it" } }])
    expect(inputValue(container, "Heading")).toBe("Launch")
    expect(container.querySelector<HTMLElement>('[aria-label="Heading"]')?.className).toContain("text-2xl")
    expect(inputValue(container, "Tagline")).toBe("Ship it")
  })

  it("leaves a type with no hint as plain text: its first text field is the heading", async () => {
    const container = await renderCards([{ type: "prose", data: { body: "Words" } }])
    expect(inputValue(container, "Body")).toBe("Words")
  })

  it("reads a localized title in the current locale, or the default's as a placeholder", async () => {
    const block = { type: "hero", data: { heading: { en: "Launch", de: "Start" } } }
    expect(inputValue(await renderCards([block], "de"), "Heading")).toBe("Start")
    const inherited = await renderCards([{ type: "hero", data: { heading: { en: "Launch" } } }], "de")
    expect(inputValue(inherited, "Heading")).toBe("")
    expect(inherited.querySelector<HTMLInputElement>('[aria-label="Heading"]')?.placeholder).toBe("Launch")
  })

  it("shows the hinted image as the image itself", async () => {
    const picture = { bucket: "images", path: "hero.png" }
    const container = await renderCards([{ type: "hero", data: { picture } }])
    expect(container.querySelector<HTMLImageElement>("img")?.getAttribute("src")).toContain("/storage/v1/object/public/images/hero.png")
    expect((await renderCards([{ type: "hero", data: {} }])).querySelector("img")).toBeNull()
  })
})
