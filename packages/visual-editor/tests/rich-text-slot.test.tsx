// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, it, vi } from "vitest"
import { PageBlockSlot, rootChildIndex } from "../src/rich-text/page-block-slot.js"
import { RICHTEXT_EVENTS, type SlotDetail, type SlotGoneDetail } from "../src/rich-text/mount-contract.js"

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
afterEach(() => { document.body.innerHTML = "" })

describe("rootChildIndex", () => {
  it("is the position of the root child that holds the element, or -1", () => {
    const root = document.createElement("div")
    root.innerHTML = "<p></p><span><b id='x'></b></span>"
    expect(rootChildIndex(root, root.querySelector("#x") ?? root)).toBe(1)
    expect(rootChildIndex(root, document.body)).toBe(-1)
  })
})

describe("PageBlockSlot", () => {
  it("announces itself on the mount with its block, marks its position, selects on press and announces its going", async () => {
    const mount = document.createElement("div")
    const slotted: SlotDetail[] = []
    const gone: SlotGoneDetail[] = []
    mount.addEventListener(RICHTEXT_EVENTS.slot, (e) => { if (e instanceof CustomEvent) slotted.push(e.detail) })
    mount.addEventListener(RICHTEXT_EVENTS.slotGone, (e) => { if (e instanceof CustomEvent) gone.push(e.detail) })
    mount.innerHTML = "<p>before</p><div id='host'></div>"
    document.body.append(mount)
    const host = mount.querySelector("#host")
    if (host === null) throw new Error("no host")
    const onSelect = vi.fn()
    const root = createRoot(host)
    await act(async () => root.render(<PageBlockSlot block={{ type: "callout", data: { tone: "info" } }} hooks={{ mount, onSelect }} />))
    const slot = host.firstElementChild
    expect(slot?.getAttribute("data-supatype-slot")).toBe(slotted[0]?.key)
    expect(slot?.getAttribute("data-supatype-node")).toBe("1")
    expect(slot?.getAttribute("data-supatype-block-type")).toBe("callout")
    expect(slot?.getAttribute("contenteditable")).toBe("false")
    expect(slotted[0]).toMatchObject({ element: slot, block: { type: "callout", data: { tone: "info" } } })
    await act(async () => { slot?.dispatchEvent(new MouseEvent("click", { bubbles: true })) })
    expect(onSelect).toHaveBeenCalledWith(1)
    await act(async () => root.render(<PageBlockSlot block={{ type: "callout", data: { tone: "warn" } }} hooks={{ mount, onSelect }} />))
    expect(slotted).toHaveLength(2)
    expect(slotted[1]?.key).toBe(slotted[0]?.key)
    await act(async () => root.unmount())
    expect(gone).toEqual([{ key: slotted[0]?.key }])
  })
})
