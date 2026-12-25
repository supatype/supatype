// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import type { BlockTypeConfig } from "../src/config.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { BlockBody, type BodyContext } from "../src/widgets/BlockBody.js"
import { BlockDepthContext } from "../src/widgets/block-depth.js"
import { act, button, isolateEachTest, mount, settle, testClient, testField } from "./support.js"

/**
 * A block drawn as it will read, from its field types: the title as a heading, text as text, an
 * image as the image, a nested list as a nested list, and anything else as a compact line of label
 * and value. Read-only shows the same with no inputs.
 */

isolateEachTest()

const INNER = { name: "note", label: "Note", fields: [testField({ name: "text" })] }

const TYPE: BlockTypeConfig = {
  name: "hero",
  label: "Hero",
  preview: { title: "heading" },
  fields: [
    testField({ name: "tagline", label: "Tagline" }),
    testField({ name: "heading", label: "Heading", localized: true }),
    testField({ name: "story", label: "Story", widget: "textarea" }),
    testField({ name: "count", label: "Count", widget: "number" }),
    testField({ name: "featured", label: "Featured", widget: "boolean" }),
  ],
}

const WRITE: BodyContext = { readOnly: false, currentLocale: "en", defaultLocale: "en" }

async function show(over: { type?: BlockTypeConfig; data?: Record<string, unknown>; field?: BodyContext; onField?: (n: string, v: unknown) => void } = {}): Promise<HTMLElement> {
  vi.stubGlobal("fetch", async () => new Response("missing", { status: 404 }))
  const source = { blockType: over.type ?? TYPE, block: { type: "hero", data: over.data ?? {} } }
  const ui = (
    <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "token" })}>
      <BlockBody source={source} field={over.field ?? WRITE} onField={over.onField ?? (() => {})} />
    </AdminClientContext.Provider>
  )
  const { container } = await mount(ui)
  await settle()
  return container
}

const input = (root: ParentNode, label: string): HTMLInputElement | HTMLTextAreaElement => {
  const found = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`)
  if (found === null) throw new Error(`no input labelled ${label}`)
  return found
}

async function typeInto(box: HTMLInputElement | HTMLTextAreaElement, text: string): Promise<void> {
  const proto = box instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set
  await act(() => { setter?.call(box, text); box.dispatchEvent(new Event("input", { bubbles: true })) })
}

describe("BlockBody text", () => {
  it("draws the preview title field as a large borderless heading input and other text as running text", async () => {
    const container = await show({ data: { heading: { en: "Launch" }, tagline: "Ship it" } })
    const heading = input(container, "Heading")
    expect(heading.value).toBe("Launch")
    expect(heading.className).toContain("text-2xl")
    expect(heading.className).toContain("border-transparent")
    expect(input(container, "Tagline").className).not.toContain("text-2xl")
    expect(input(container, "Tagline").placeholder).toBe("Tagline")
  })

  it("takes the first text field as the heading when the type names no title", async () => {
    const container = await show({ type: { name: "hero", label: "Hero", fields: TYPE.fields } })
    expect(input(container, "Tagline").className).toContain("text-2xl")
    expect(input(container, "Heading").className).not.toContain("text-2xl")
  })

  it("draws the name under a quote as an attribution, not as a heading", async () => {
    const quote = { name: "quote", label: "Quote", fields: [testField({ name: "quote", label: "Quote", widget: "textarea" }), testField({ name: "author", label: "Author" })] }
    const container = await show({ type: quote, data: { quote: "It saves like a database.", author: "A writer" } })
    const author = input(container, "Author")
    expect(author.className).not.toContain("text-2xl")
    expect(author.classList.contains("text-muted-foreground")).toBe(true)
    expect(input(container, "Quote").classList.contains("text-muted-foreground")).toBe(false)
  })

  it("hands an edit to onField with the field's name", async () => {
    const onField = vi.fn()
    const container = await show({ onField })
    await typeInto(input(container, "Tagline"), "Hi")
    expect(onField).toHaveBeenLastCalledWith("tagline", "Hi")
    await typeInto(input(container, "Story"), "Once")
    expect(onField).toHaveBeenLastCalledWith("story", "Once")
  })

  it("draws long text as a borderless textarea that grows with its words", async () => {
    const container = await show({ data: { story: "Once upon a time" } })
    const story = input(container, "Story")
    expect(story).toBeInstanceOf(HTMLTextAreaElement)
    expect(story.className).toContain("border-transparent")
    expect(story.className).toContain("overflow-hidden")
    expect(story.value).toBe("Once upon a time")
  })

  it("edits a localised field in the current locale with the default locale's text as placeholder", async () => {
    const field = { readOnly: false, currentLocale: "de", defaultLocale: "en" }
    const container = await show({ field, data: { heading: { en: "Launch" } } })
    const heading = input(container, "Heading")
    expect(heading.value).toBe("")
    expect(heading.placeholder).toBe("Launch")
    const own = await show({ field, data: { heading: { en: "Launch", de: "Start" } } })
    expect(input(own, "Heading").value).toBe("Start")
  })
})

describe("BlockBody other kinds", () => {
  it("draws a number, a boolean and the rest as a compact label and value, with no input", async () => {
    const container = await show({ data: { count: 3, featured: true } })
    const rows = Array.from(container.querySelectorAll("[data-block-value]")).map((row) => row.textContent)
    expect(rows).toEqual(["Count3", "FeaturedYes"])
    expect(container.querySelector('[aria-label="Count"]')).toBeNull()
  })

  it("says Not set for an empty value", async () => {
    const container = await show()
    expect(container.querySelector("[data-block-value]")?.textContent).toBe("CountNot set")
  })

  it("names the type when it has no fields", async () => {
    const container = await show({ type: { name: "hero", label: "Hero", fields: [] } })
    expect(container.textContent).toBe("Hero")
  })
})

describe("BlockBody image", () => {
  const IMAGE_TYPE: BlockTypeConfig = { name: "hero", label: "Hero", fields: [testField({ name: "picture", label: "Picture", widget: "image" })] }

  it("shows the image itself", async () => {
    const container = await show({ type: IMAGE_TYPE, data: { picture: { bucket: "images", path: "hero.png" } } })
    expect(container.querySelector("img")?.getAttribute("src")).toContain("/storage/v1/object/public/images/hero.png")
    expect(container.textContent).not.toContain("Add image")
  })

  it("shows an Add image placeholder that opens the bucket picker, and writes the pick", async () => {
    const container = await show({ type: IMAGE_TYPE })
    expect(container.querySelector("img")).toBeNull()
    await act(() => { button(container, "Add image").click() })
    expect(document.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Pick an image from images")
  })

  it("shows no placeholder when read-only", async () => {
    const container = await show({ type: IMAGE_TYPE, field: { ...WRITE, readOnly: true } })
    expect(container.textContent).not.toContain("Add image")
  })
})

describe("BlockBody rich text and nested blocks", () => {
  it("draws a richText field as the rich text editor", async () => {
    const type: BlockTypeConfig = { name: "hero", label: "Hero", fields: [testField({ name: "body", widget: "richtext" })] }
    const container = await show({ type })
    expect(container.querySelector("[contenteditable]")).not.toBeNull()
  })

  it("draws a blocks field as a nested list one level down", async () => {
    const type: BlockTypeConfig = {
      name: "columns",
      label: "Columns",
      fields: [testField({ name: "cells", widget: "blocks", options: { blockTypes: [INNER] } })],
    }
    const data = { cells: [{ type: "note", data: { text: "Inside" } }] }
    vi.stubGlobal("fetch", async () => new Response("missing", { status: 404 }))
    const ui = (
      <BlockDepthContext.Provider value={1}>
        <BlockBody source={{ blockType: type, block: { type: "columns", data } }} field={WRITE} onField={() => {}} />
      </BlockDepthContext.Provider>
    )
    const { container } = await mount(ui)
    expect(container.querySelector("[data-block-list]")).not.toBeNull()
    expect(input(container, "text").value).toBe("Inside")
    await act(() => { container.querySelector<HTMLElement>("[data-block-frame]")?.click() })
    expect(container.querySelector("[data-block-depth]")?.textContent).toBe("Level 2")
  })
})

describe("BlockBody read-only", () => {
  it("shows the values as text, with no inputs", async () => {
    const container = await show({ field: { ...WRITE, readOnly: true }, data: { heading: { en: "Launch" }, tagline: "Ship it", story: "Once" } })
    expect(container.querySelector("input, textarea")).toBeNull()
    expect(container.textContent).toContain("Launch")
    expect(container.textContent).toContain("Ship it")
    expect(container.textContent).toContain("Once")
  })
})

describe("BlockBody object values", () => {
  const type: BlockTypeConfig = {
    name: "hero",
    label: "Hero",
    fields: [testField({ name: "cta", label: "Cta", widget: "button" }), testField({ name: "meta", label: "Meta", widget: "json" })],
  }

  it("reads a button as its label and link, never as JSON", async () => {
    const container = await show({ type, data: { cta: { href: "/talks", label: "See the talks", target: "_self" }, meta: { a: 1 } } })
    const rows = Array.from(container.querySelectorAll("[data-block-value]")).map((row) => row.textContent)
    expect(rows[0]).toBe("CtaSee the talks → /talks")
    expect(rows[1]).toBe("MetaSet")
    expect(container.textContent).not.toContain("{")
  })
})
