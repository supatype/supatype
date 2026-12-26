// @vitest-environment jsdom
import React from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { BlockEntry, EditorBlockType, EditorParts, EditorThemeClasses, OnSelectBlock, RenderBlock, RenderBlockFields } from "@supatype/editor"
import { BlockInspectorProvider, useBlockInspector, type InspectedBlock } from "../src/components/block-inspector.js"
import { RichTextWidget } from "../src/widgets/RichTextWidget.js"
import { isRecord } from "@supatype/types/lexical"
import { BlockDepthContext } from "../src/widgets/block-depth.js"
import { act, isolateEachTest, mount, testField, typeIntoField } from "./support.js"

/**
 * The editor draws the document; Studio supplies the block kinds and the form for a block's fields.
 * The editor is replaced by a stub that records what Studio passed it, so each test reads the
 * props Studio sends and drives `renderBlockFields` the way the editor's popover does.
 */

interface SeenProps {
  blockTypes?: readonly EditorBlockType[]
  renderBlockFields?: RenderBlockFields
  renderBlock?: RenderBlock
  onSelectBlock?: OnSelectBlock
  locale?: string
  defaultLocale?: string
  parts?: Partial<EditorParts>
  theme?: EditorThemeClasses
}

const seen: { props: SeenProps | null } = { props: null }

vi.mock("@supatype/editor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@supatype/editor")>()
  return { ...actual, RichTextEditor: (props: SeenProps) => { seen.props = props; return null } }
})

isolateEachTest()

beforeEach(() => { seen.props = null })

const BLOCK_TYPES = [
  {
    name: "hero",
    label: "Hero",
    icon: "megaphone",
    preview: { title: "heading" },
    fields: [
      { name: "heading", label: "Heading", widget: "text", required: false, localized: true },
      { name: "kicker", label: "Kicker", widget: "text", required: false, localized: false },
    ],
  },
]

/** The same block as the engine describes it inside a `Localized<RichText>`: every field `localized: false` (D4). */
const PLAIN_BLOCK_TYPES = BLOCK_TYPES.map((bt) => ({ ...bt, fields: bt.fields.map((f) => ({ ...f, localized: false })) }))

const HERO: BlockEntry = { type: "hero", data: { heading: { en: "Hi", de: "Hallo" }, kicker: "News" } }

async function mountField(over: { localized: boolean; locale?: string }): Promise<{ onChange: ReturnType<typeof vi.fn> }> {
  const onChange = vi.fn()
  const blockTypes = over.localized ? PLAIN_BLOCK_TYPES : BLOCK_TYPES
  const config = testField({ name: "body", widget: "richtext", localized: over.localized, options: { blockTypes } })
  await mount(
    <RichTextWidget config={config} value={null} onChange={onChange} readOnly={false} currentLocale={over.locale ?? "de"} defaultLocale="en" />,
  )
  return { onChange }
}

/** Opens `block`'s fields the way the editor's popover does, and returns what the block was written back as. */
async function openBlock(block: BlockEntry): Promise<{ container: HTMLElement; written: BlockEntry[] }> {
  const render = seen.props?.renderBlockFields
  if (render === undefined) throw new Error("the widget passed no renderBlockFields")
  const written: BlockEntry[] = []
  const view = await mount(<div>{render(block, (next) => { written.push(next) })}</div>)
  return { container: view.container, written }
}

describe("RichTextWidget blocks", () => {
  it("passes the field's block types and the current locale to the editor", async () => {
    await mountField({ localized: false })
    expect(seen.props?.locale).toBe("de")
    expect(seen.props?.defaultLocale).toBe("en")
    expect(seen.props?.blockTypes).toEqual([{ name: "hero", label: "Hero", icon: "megaphone", preview: { title: "heading" } }])
  })

  it("passes no block types for a field that has none", async () => {
    const config = testField({ name: "body", widget: "richtext" })
    await mount(<RichTextWidget config={config} value={null} onChange={() => {}} readOnly={false} />)
    expect(seen.props?.blockTypes).toBeUndefined()
    expect(seen.props?.renderBlockFields).toBeUndefined()
  })

  it("writes a block's field edit back as the whole next entry", async () => {
    await mountField({ localized: false })
    const { container, written } = await openBlock(HERO)
    await typeIntoField(container, "kicker", "Big news")
    expect(written.at(-1)).toEqual({ type: "hero", data: { heading: { en: "Hi", de: "Hallo" }, kicker: "Big news" } })
  })

  it("writes a localised sub-field only in the current locale", async () => {
    await mountField({ localized: false, locale: "de" })
    const { container, written } = await openBlock(HERO)
    await typeIntoField(container, "heading", "Hallo Welt")
    expect(written.at(-1)?.data["heading"]).toEqual({ en: "Hi", de: "Hallo Welt" })
  })

  it("shows the current locale's value, and the default's as the placeholder of a locale with none", async () => {
    await mountField({ localized: false, locale: "fr" })
    const { container } = await openBlock(HERO)
    const input = container.querySelector<HTMLInputElement>("#field-heading")
    expect(input?.value).toBe("")
    expect(input?.placeholder).toBe("Hi")
  })

  it("writes plain values in a Localized rich text field, whose block fields the engine marks not localised", async () => {
    await mountField({ localized: true, locale: "de" })
    const { container, written } = await openBlock({ type: "hero", data: { heading: "Hallo" } })
    await typeIntoField(container, "heading", "Hallo Welt")
    expect(written.at(-1)?.data["heading"]).toBe("Hallo Welt")
  })
})

function part<K extends keyof EditorParts>(name: K): EditorParts[K] {
  const found = seen.props?.parts?.[name]
  if (found === undefined) throw new Error(`the widget passed no ${name} part`)
  return found as EditorParts[K]
}

describe("RichTextWidget block parts", () => {
  it("draws a block icon with Studio's own icon for a name it knows", async () => {
    await mountField({ localized: false })
    const BlockIcon = part("BlockIcon")
    const view = await mount(<BlockIcon name="megaphone" />)
    expect(view.container.querySelector("svg")).not.toBeNull()
  })

  it("draws a name Studio has no icon for as a letter in a small square, and a glyph as itself", async () => {
    await mountField({ localized: false })
    const BlockIcon = part("BlockIcon")
    const view = await mount(<><BlockIcon name="no-such-icon-name" /><BlockIcon name="!" /></>)
    expect(view.container.querySelector("svg")).toBeNull()
    expect(Array.from(view.container.querySelectorAll("[data-block-icon-fallback]")).map((m) => m.textContent)).toEqual(["N", "!"])
  })

  it("draws the appender as the quiet ghost row the blocks list uses", async () => {
    await mountField({ localized: false })
    const AppendButton = part("AppendButton")
    const view = await mount(<AppendButton label="Add block at the end" onMouseDown={() => {}} onClick={() => {}}>+ Add block</AppendButton>)
    const row = view.container.querySelector("button")
    expect(row?.getAttribute("aria-label")).toBe("Add block at the end")
    expect(row?.textContent).toBe("Add block")
    expect(row?.querySelector("svg")).not.toBeNull()
    expect(row?.className).not.toContain("font-semibold")
  })

  it("draws a block in a document as a borderless frame, as a blocks field does, and elsewhere as a card", async () => {
    const config = testField({ name: "body", widget: "richtext", options: { blockTypes: BLOCK_TYPES } })
    await mount(<RichTextWidget config={config} value={null} onChange={() => {}} readOnly={false} variant="document" />)
    const themed = (key: "block" | "blockSelected"): string => {
      const found: unknown = seen.props?.theme?.[key]
      return typeof found === "string" ? found : ""
    }
    expect(themed("block")).toContain("border-transparent")
    expect(themed("block")).not.toContain("bg-muted")
    expect(themed("blockSelected")).toContain("border-primary")
    await mountField({ localized: false })
    expect(themed("block")).toContain("bg-muted")
  })

  it("closes the block popover on a press outside it and its anchor", async () => {
    await mountField({ localized: false })
    const Popover = part("Popover")
    const anchor = document.createElement("div")
    document.body.appendChild(anchor)
    const onClose = vi.fn()
    await mount(<Popover label="Hero fields" anchor={anchor} onClose={onClose}>x</Popover>)
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))
    expect(onClose).toHaveBeenCalledTimes(1)
    anchor.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))
    expect(onClose).toHaveBeenCalledTimes(1)
    anchor.remove()
  })
})

describe("RichTextWidget blocks count as a level", () => {
  const COLUMNS = {
    name: "columns",
    label: "Columns",
    fields: [{ name: "cells", label: "Cells", widget: "blocks", required: false, localized: false, options: { blockTypes: BLOCK_TYPES } }],
  }

  async function mountAt(outerDepth: number): Promise<void> {
    const config = testField({ name: "body", widget: "richtext", options: { blockTypes: [...BLOCK_TYPES, COLUMNS] } })
    await mount(
      <BlockDepthContext.Provider value={outerDepth}>
        <RichTextWidget config={config} value={null} onChange={() => {}} readOnly={false} />
      </BlockDepthContext.Provider>,
    )
  }

  it("offers every block type of the field", async () => {
    await mountAt(1)
    expect(seen.props?.blockTypes?.map((bt) => bt.name)).toEqual(["hero", "columns"])
  })

  it("draws a block's fields one level below the editor", async () => {
    await mountAt(1)
    const render = seen.props?.renderBlockFields
    if (render === undefined) throw new Error("the widget passed no renderBlockFields")
    const fields = render(HERO, () => {})
    if (!React.isValidElement(fields)) throw new Error("renderBlockFields did not return an element")
    expect(fields.type).toBe(BlockDepthContext.Provider)
    expect(isRecord(fields.props) ? fields.props["value"] : undefined).toBe(2)
  })
})

describe("RichTextWidget blocks in a record editor with a sidebar", () => {
  const shown: { block: InspectedBlock | null } = { block: null }

  /** Reads what the sidebar would show, as the record sidebar does. */
  function SidebarProbe(): null {
    shown.block = useBlockInspector().inspected
    return null
  }

  async function mountWithSidebar(): Promise<void> {
    const config = testField({ name: "body", widget: "richtext", options: { blockTypes: BLOCK_TYPES } })
    await mount(
      <BlockInspectorProvider>
        <RichTextWidget config={config} value={null} onChange={() => {}} readOnly={false} currentLocale="en" defaultLocale="en" />
        <SidebarProbe />
      </BlockInspectorProvider>,
    )
  }

  beforeEach(() => { shown.block = null })

  it("gives the editor no body or selection handler outside a record editor, so blocks stay cards with a popover", async () => {
    await mountField({ localized: false })
    expect(seen.props?.renderBlock).toBeUndefined()
    expect(seen.props?.onSelectBlock).toBeUndefined()
    expect(seen.props?.renderBlockFields).toBeDefined()
  })

  it("draws a block's body as it reads, its title typed into in place", async () => {
    await mountWithSidebar()
    const render = seen.props?.renderBlock
    if (render === undefined) throw new Error("the widget passed no renderBlock")
    const written: BlockEntry[] = []
    const view = await mount(<div>{render({ block: HERO, selected: false, editable: true, onChange: (next) => { written.push(next) } })}</div>)
    const heading = view.container.querySelector<HTMLInputElement>("input[aria-label='Heading']")
    if (heading === null) throw new Error("no title input")
    expect(heading.value).toBe("Hi")
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
    await act(async () => {
      setter?.call(heading, "Hello")
      heading.dispatchEvent(new Event("input", { bubbles: true }))
    })
    expect(written.at(-1)?.data["heading"]).toEqual({ en: "Hello", de: "Hallo" })
  })

  it("shows the selected block in the sidebar, and clears it when the selection leaves", async () => {
    await mountWithSidebar()
    const select = seen.props?.onSelectBlock
    if (select === undefined) throw new Error("the widget passed no onSelectBlock")
    await act(async () => { select({ key: "7", block: HERO, onChange: () => {} }) })
    expect(shown.block?.label).toBe("Hero")
    expect(shown.block?.id).toBe("body:7")
    await act(async () => { select(null) })
    expect(shown.block).toBeNull()
  })
})
