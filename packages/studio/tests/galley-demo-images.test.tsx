// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEMO_SAVE_NOTICE, GalleyDemo } from "../src/demo/index.js"
import { DEMO_PICTURES } from "../src/demo/pictures.js"
import { Blocks } from "../src/demo/site/blocks.js"
import { act, button, click, findButton, isolateEachTest, mount, settle } from "./support.js"
import { outsideRequests, stubDemoFetch } from "./support-demo.js"

/** The demo's image block: a real image field over pictures that ship with the demo. */

isolateEachTest()

let asked: string[] = []

beforeEach(() => {
  asked = stubDemoFetch()
  let made = 0
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:demo-${++made}`)
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined)
})

afterEach(() => { vi.restoreAllMocks() })

async function openBlocks(): Promise<HTMLElement> {
  const { container } = await mount(<GalleyDemo />)
  await settle(6)
  await click(container.querySelector<HTMLElement>('[role=tab][data-tab="blocks"]'), 8)
  return container
}

const picture = (c: ParentNode): HTMLImageElement | null => c.querySelector<HTMLImageElement>('[data-block-frame] img[alt="Image"]')
const thumbs = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="dialog"] img')].map((img) => img.closest("button")!)

describe("the demo's image block", () => {
  it("lists the bundled pictures, and picking one changes the block's picture without leaving the demo", async () => {
    const container = await openBlocks()
    const before = picture(container)?.getAttribute("src")
    await click(button(container, "Replace"), 8)
    expect(DEMO_PICTURES.length).toBeGreaterThanOrEqual(5)
    expect(thumbs().map((t) => t.title)).toEqual(DEMO_PICTURES.map((p) => p.name))
    await click(thumbs().find((t) => t.title === "aurora.svg"), 8)
    expect(picture(container)?.getAttribute("src")).not.toBe(before)
    expect(outsideRequests(asked)).toEqual([])
    expect(asked).toContain(DEMO_PICTURES.find((p) => p.name === "aurora.svg")?.url)
  })

  it("downloads each picture once, however often it is shown", async () => {
    const container = await openBlocks()
    for (const name of ["aurora.svg", "chart.svg", "aurora.svg"]) {
      await click(button(container, "Replace"), 8)
      await click(thumbs().find((t) => t.title === name), 8)
    }
    expect(asked).toEqual([...new Set(asked)])
  })

  it("says it is a demo on upload, and uploads nothing", async () => {
    const container = await openBlocks()
    await click(button(container, "Replace"), 8)
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Upload new image"]')!
    Object.defineProperty(input, "files", { value: [new File(["x"], "mine.png", { type: "image/png" })] })
    await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })) })
    await settle(8)
    expect(container.querySelector("[role=status].absolute")?.textContent).toBe(DEMO_SAVE_NOTICE)
    expect(outsideRequests(asked)).toEqual([])
  })

  it("goes back to Add image on Remove", async () => {
    const container = await openBlocks()
    await click(button(container, "Remove"), 8)
    expect(picture(container)).toBeNull()
    expect(findButton(container, "Add image")).toBeDefined()
  })

  it("is drawn on the site's page from its storage reference, and not at all once removed", async () => {
    const block = (image: unknown): unknown => [{ type: "image", data: { image, caption: "", alt: "A chart" } }]
    const shown = await mount(<Blocks blocks={block({ bucket: "demo", path: "chart.svg" })} />)
    expect(shown.container.querySelector("img")?.getAttribute("src")).toBe(DEMO_PICTURES.find((p) => p.name === "chart.svg")?.url)
    const gone = await mount(<Blocks blocks={block(null)} />)
    expect(gone.container.querySelector("img")).toBeNull()
  })
})
