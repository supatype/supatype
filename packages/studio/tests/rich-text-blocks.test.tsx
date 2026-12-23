// @vitest-environment jsdom
import React from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { EditorBlockType, RenderBlockFields, BlockEntry } from "@supatype/editor"
import { RichTextWidget } from "../src/widgets/RichTextWidget.js"
import { isolateEachTest, mount, testField, typeIntoField } from "./support.js"

/**
 * The editor draws the document; Studio supplies the block kinds and the form for a block's fields.
 * The editor is replaced by a stub that records what Studio passed it, so each test reads the
 * props Studio sends and drives `renderBlockFields` the way the editor's popover does.
 */

interface SeenProps {
  blockTypes?: readonly EditorBlockType[]
  renderBlockFields?: RenderBlockFields
  locale?: string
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

const HERO: BlockEntry = { type: "hero", data: { heading: { en: "Hi", de: "Hallo" }, kicker: "News" } }

async function mountField(over: { localized: boolean; locale?: string }): Promise<{ onChange: ReturnType<typeof vi.fn> }> {
  const onChange = vi.fn()
  const config = testField({ name: "body", widget: "richtext", localized: over.localized, options: { blockTypes: BLOCK_TYPES } })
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
    expect(seen.props?.blockTypes).toEqual([{ name: "hero", label: "Hero", preview: { title: "heading" } }])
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

  it("writes plain values in a Localized rich text field", async () => {
    await mountField({ localized: true, locale: "de" })
    const { container, written } = await openBlock({ type: "hero", data: { heading: "Hallo" } })
    await typeIntoField(container, "heading", "Hallo Welt")
    expect(written.at(-1)?.data["heading"]).toBe("Hallo Welt")
  })
})
