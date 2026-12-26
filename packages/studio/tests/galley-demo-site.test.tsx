// @vitest-environment jsdom
import React from "react"
import { describe, expect, it } from "vitest"
import { sampleRecord } from "../src/demo/sample-document.js"
import { SitePage } from "../src/demo/site/SitePage.js"
import { blockEntriesOf } from "../src/lib/block-ops.js"
import { isolateEachTest, mount, settle } from "./support.js"

/**
 * The sample site page the Galley demo frames in Page mode: the record drawn as a web page, marked
 * so the visual editor can find every block and type into its text.
 */

isolateEachTest()

const marked = (c: ParentNode, field: string): Element[] => [...c.querySelectorAll(`[data-supatype-field="${field}"]`)]

async function open(): Promise<HTMLElement> {
  const { container } = await mount(<SitePage />)
  await settle(6)
  return container
}

describe("the Galley demo's site page", () => {
  it("marks every block of the record, and the blocks inside columns", async () => {
    const container = await open()
    const body = blockEntriesOf(sampleRecord()["body"])
    expect(container.querySelectorAll('[data-supatype-block-of="body"]').length).toBe(body.length)
    expect(container.querySelector('[data-supatype-blocks="cells"] [data-supatype-block-of="cells"]')).not.toBeNull()
  })

  it("marks the title, headings and rich text so they are edited in place", async () => {
    const container = await open()
    expect(marked(container, "title")[0]?.textContent).toBe("Say hello to Galley")
    for (const field of ["summary", "heading", "subheading", "title", "body", "quote", "author", "caption", "text", "footnote"]) {
      expect(marked(container, field).length, field).toBeGreaterThan(0)
    }
    expect(container.querySelector("img")?.getAttribute("alt")).not.toBe("")
  })
})
