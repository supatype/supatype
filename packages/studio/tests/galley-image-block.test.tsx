// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { blockSelectMessage } from "@supatype/client/bindings"
import type { BlockTypeConfig } from "../src/config.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { LocaleContext } from "../src/hooks/useLocale.js"
import { BlockBody, type BodyContext } from "../src/widgets/BlockBody.js"
import { PageWithSidebar } from "./support-galley-page.js"
import { act, button, click, findButton, isolateEachTest, mount, settle, testClient, testField, testModel } from "./support.js"
import { np } from "./support-nested-blocks.js"

/** An image block's picture can be replaced or removed, on the block and in Page mode's sidebar. */

const PICTURE = testField({ name: "picture", label: "Picture", widget: "image" })
const IMAGE_TYPE: BlockTypeConfig = { name: "image", label: "Image", fields: [PICTURE] }
const SET = { picture: { bucket: "images", path: "hero.png" } }
const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "token" })

isolateEachTest()

beforeEach(() => {
  vi.stubGlobal("fetch", async (input: string) => String(input).includes("/object/list/")
    ? Response.json([{ id: "1", bucket_id: "images", name: "other.png", owner: null, metadata: {}, created_at: "", updated_at: "", last_accessed_at: "", size: 1, mimetype: "image/png" }])
    : new Response("missing", { status: 404 }))
})

afterEach(() => { vi.restoreAllMocks() })

async function show(field: BodyContext, onField: (name: string, value: unknown) => void = () => {}): Promise<HTMLElement> {
  const source = { blockType: IMAGE_TYPE, block: { type: "image", data: SET } }
  const { container } = await mount(
    <AdminClientContext.Provider value={CLIENT}><BlockBody source={source} field={field} onField={onField} /></AdminClientContext.Provider>,
  )
  await settle(8)
  return container
}

const toolbar = (): HTMLElement | null => document.querySelector('[role="toolbar"][aria-label="Picture tools"]')
const WRITE: BodyContext = { readOnly: false, currentLocale: "en", defaultLocale: "en" }

describe("a set image on its block", () => {
  it("offers Replace and Remove over the picture, shown on hover and focus", async () => {
    await show(WRITE)
    expect(toolbar()?.className).toContain("group-hover:opacity-100")
    expect(toolbar()?.className).toContain("group-focus-within:opacity-100")
    expect(findButton(toolbar()!, "Replace")).toBeDefined()
    expect(findButton(toolbar()!, "Remove")).toBeDefined()
  })

  it("removes the picture by writing null", async () => {
    const onField = vi.fn()
    const container = await show(WRITE, onField)
    await click(button(container, "Remove"), 8)
    expect(onField).toHaveBeenLastCalledWith("picture", null)
  })

  it("replaces the picture from the bucket picker", async () => {
    const onField = vi.fn()
    const container = await show(WRITE, onField)
    await click(button(container, "Replace"), 8)
    await click(document.querySelector<HTMLElement>('[role="dialog"] [title="other.png"]'), 8)
    expect(onField).toHaveBeenLastCalledWith("picture", { bucket: "images", path: "other.png" })
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it("has no toolbar when read-only", async () => {
    const container = await show({ ...WRITE, readOnly: true })
    expect(container.querySelector("img")).not.toBeNull()
    expect(toolbar()).toBeNull()
  })
})

describe("Page mode's Block tab", () => {
  it("lists the image field with its picture, Replace and Remove", async () => {
    vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
    vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(window)
    const body = testField({ name: "body", label: "Body", widget: "blocks", options: { blockTypes: [IMAGE_TYPE] } })
    const form = { fields: [body], values: { body: [{ type: "image", data: SET }] }, onChange: () => {}, keyColumns: ["id"], currentLocale: "en", defaultLocale: "en", recordSyncKey: "r1", slugFollowSource: false }
    await mount(
      <AdminClientContext.Provider value={CLIENT}>
        <LocaleContext.Provider value={{ currentLocale: "en", defaultLocale: "en", locales: [{ code: "en", label: "English" }], setLocale: () => undefined }}>
          <PageWithSidebar previewUrl="https://app.example.com/home" model={testModel({ name: "Page" })} canWrite form={form} />
        </LocaleContext.Provider>
      </AdminClientContext.Provider>,
    )
    const event = Object.assign(new Event("message"), { data: blockSelectMessage("body", np(0)), origin: "https://app.example.com", source: window })
    await act(async () => { window.dispatchEvent(event) })
    await settle(8)
    const panel = document.querySelector<HTMLElement>('[aria-label="Record metadata"]')!
    expect(panel.querySelector("img")?.getAttribute("src")).toContain("hero.png")
    expect(findButton(panel, "Replace")).toBeDefined()
    expect(findButton(panel, "Remove")).toBeDefined()
  })
})
