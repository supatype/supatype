// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import type { BlockTypeConfig } from "../src/config.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { BlockFieldList } from "../src/widgets/BlockFieldList.js"
import { act, button, isolateEachTest, mount, settle, testClient, testField } from "./support.js"

/**
 * The Block tab holds settings, not content: a field the block's body edits on the page is left out
 * of it, and one line says so when nothing else is left. Every field stays behind "All fields".
 */

isolateEachTest()

const HERO: BlockTypeConfig = {
  name: "hero",
  label: "Hero",
  fields: [
    testField({ name: "heading", label: "Heading" }),
    testField({ name: "story", label: "Story", widget: "textarea" }),
    testField({ name: "columns", label: "Columns", widget: "number" }),
  ],
}

const TEXT_ONLY: BlockTypeConfig = { ...HERO, fields: HERO.fields.slice(0, 2) }
const FIELD = { readOnly: false, currentLocale: "en", defaultLocale: "en" }

async function show(blockType: BlockTypeConfig, inPlace: boolean): Promise<HTMLElement> {
  vi.stubGlobal("fetch", async () => new Response("missing", { status: 404 }))
  const ui = (
    <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "token" })}>
      <BlockFieldList block={{ type: "hero", data: {} }} blockType={blockType} field={FIELD} onField={() => {}} {...(inPlace && { inPlace })} />
    </AdminClientContext.Provider>
  )
  const { container } = await mount(ui)
  await settle()
  return container
}

describe("the Block tab's settings", () => {
  it("lists every field when the body edits nothing in place", async () => {
    const root = await show(HERO, false)
    expect(root.textContent).toContain("Heading")
    expect(root.textContent).toContain("Columns")
    expect(root.textContent).not.toContain("All fields")
  })

  it("lists only the fields the body does not edit in place", async () => {
    const root = await show(HERO, true)
    const settings = root.querySelector("[data-block-settings]")
    expect(settings?.textContent).toContain("Columns")
    expect(settings?.textContent).not.toContain("Heading")
    expect(settings?.textContent).not.toContain("Story")
  })

  it("says where the text is edited when every field is edited in place", async () => {
    const root = await show(TEXT_ONLY, true)
    expect(root.textContent).toContain("Edit this block's text on the page.")
    expect(root.querySelector("[data-block-settings]")).toBeNull()
  })

  it("keeps the full list behind All fields", async () => {
    const root = await show(TEXT_ONLY, true)
    expect(root.textContent).not.toContain("Heading")
    const toggle = button(root, "All fields")
    await act(() => { toggle.click() })
    expect(root.textContent).toContain("Heading")
    expect(root.textContent).toContain("Story")
  })
})
