// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { BlocksWidget } from "../src/widgets/BlocksWidget.js"
import { act, isolateEachTest, mount, settle, testClient, testField } from "./support.js"

/**
 * A block's header names its type with the schema's icon and label, and its actions are icon
 * buttons with names a screen reader says. It used to print the icon's name as text ("megaphone
 * Hero") and label the actions "D" and "X", and the block count floated beside the first block,
 * squeezing it narrower than the rest.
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

function headers(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>("[data-block-header]"))
}

describe("BlocksWidget", () => {
  it("draws each block type's icon and shows only its label as text", async () => {
    const rows = headers(await renderBlocks())
    expect(rows.map((row) => row.querySelector("[data-block-type]")?.textContent)).toEqual(["Hero", "Prose", "Speaker grid"])
    for (const row of rows) expect(row.querySelector("[data-block-type] svg")).not.toBeNull()
  })

  it("names every action for a screen reader and shows no letters for them", async () => {
    const [first] = headers(await renderBlocks())
    if (!first) throw new Error("no block rendered")
    // Five buttons: the block's own (its type, which opens it) and the four icon-only actions.
    const [toggle, ...actions] = Array.from(first.querySelectorAll("button"))
    expect(toggle?.textContent).toBe("Hero")
    expect(actions.map((b) => b.getAttribute("aria-label"))).toEqual(["Move Hero up", "Move Hero down", "Duplicate Hero", "Delete Hero"])
    for (const b of actions) expect(b.textContent?.trim()).toBe("")
  })

  // The header was a clickable row with no button, so a block could not be opened from the keyboard.
  it("opens a block from a disclosure button, which Enter and Space reach", async () => {
    const [first] = headers(await renderBlocks())
    const toggle = first?.querySelector<HTMLButtonElement>('[data-ui="disclosure-button"]')
    if (!toggle) throw new Error("no disclosure button")
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    await act(() => { toggle.click() })
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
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
    const [first] = headers(await renderBlocks(onChange))
    const duplicate = first?.querySelector<HTMLButtonElement>('button[aria-label="Duplicate Hero"]')
    if (!duplicate) throw new Error("no duplicate button")
    await act(() => { duplicate.click() })
    const next: unknown = onChange.mock.calls[0]?.[0]
    const types = Array.isArray(next) ? next.map((b: unknown) => (typeof b === "object" && b !== null && "type" in b ? b.type : null)) : null
    expect(types).toEqual(["hero", "hero", "prose", "speakers"])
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

const text = (root: ParentNode, selector: string): string | null => root.querySelector(selector)?.textContent ?? null

describe("BlocksWidget preview hints", () => {
  it("shows the hinted title and subtitle, with the type as a badge", async () => {
    const [header] = headers(await renderCards([{ type: "hero", data: { heading: { en: "Launch" }, tagline: "Ship it" } }]))
    expect(text(header!, "[data-block-title]")).toBe("Launch")
    expect(text(header!, "[data-block-subtitle]")).toBe("Ship it")
    expect(header?.querySelector("[data-ui=badge] [data-block-type]")?.textContent).toBe("Hero")
    expect(header?.querySelector("[data-block-title]")?.closest("[class*=opacity]")).toBeNull()
  })

  it("leaves a type with no hint as it was: the label and icon only", async () => {
    const [header] = headers(await renderCards([{ type: "prose", data: { body: "Words" } }]))
    expect(header?.querySelector("[data-block-title]")).toBeNull()
    expect(header?.querySelector("[data-ui=badge]")).toBeNull()
    expect(header?.querySelector('[data-ui="disclosure-button"]')?.textContent).toBe("Prose")
  })

  it("falls back to the type's label while the hinted field is empty", async () => {
    const [header] = headers(await renderCards([{ type: "hero", data: { heading: { en: "   " }, tagline: "" } }]))
    expect(text(header!, "[data-block-title]")).toBe("Hero")
    expect(header?.querySelector("[data-block-subtitle]")).toBeNull()
  })

  it("reads a localized title in the current locale, or the default's greyed", async () => {
    const block = { type: "hero", data: { heading: { en: "Launch", de: "Start" } } }
    const own = headers(await renderCards([block], "de"))[0]
    expect(text(own!, "[data-block-title]")).toBe("Start")
    expect(own?.innerHTML).not.toContain("opacity-60")
    const inherited = headers(await renderCards([{ type: "hero", data: { heading: { en: "Launch" } } }], "de"))[0]
    expect(text(inherited!, "[data-block-title]")).toBe("Launch")
    expect(inherited?.innerHTML).toContain("opacity-60")
  })

  it("shows the hinted image as a thumbnail", async () => {
    const picture = { bucket: "images", path: "hero.png" }
    const [header] = headers(await renderCards([{ type: "hero", data: { picture } }]))
    const thumb = header?.querySelector<HTMLImageElement>("img[data-block-thumb]")
    expect(thumb?.getAttribute("src")).toContain("/storage/v1/object/public/images/hero.png")
    expect(headers(await renderCards([{ type: "hero", data: {} }]))[0]?.querySelector("img")).toBeNull()
  })
})
