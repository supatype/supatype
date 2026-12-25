// Where a floating panel is put: under its anchor, over it when there is no room below, and always
// inside the window, with its own scroll when it fits on neither side.
import { test } from "node:test"
import assert from "node:assert/strict"
import { act, editorPackage, settle } from "./dom.mjs"

const { createElement } = await import("react")
const { createRoot } = await import("react-dom/client")

const rect = (top, left, width, height) => ({ x: left, y: top, top, left, right: left + width, bottom: top + height, width, height, toJSON() { return this } })

/**
 * Opens a popover of `size` by an anchor at `at`, in a window 1024 by 620, and returns the style of
 * its box. `move` puts the anchor elsewhere and scrolls the page.
 */
async function open(at, size) {
  const anchor = document.body.appendChild(document.createElement("button"))
  const original = window.HTMLElement.prototype.getBoundingClientRect
  const height = window.innerHeight
  let where = at
  Object.defineProperty(window, "innerHeight", { value: 620, configurable: true })
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this === anchor) return rect(where.top, where.left, 100, 20)
    return this.getAttribute("role") === "dialog" ? rect(0, 0, size.width, size.height) : rect(0, 0, 0, 0)
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")))
  await act(async () => { root.render(createElement(editorPackage.AnchoredPopover, { label: "Fields", anchor, onClose: () => {} }, "x")) })
  await settle()
  const style = () => document.querySelector("[role=dialog]").style
  const move = async (to) => {
    where = to
    await act(async () => { window.dispatchEvent(new window.Event("scroll")) })
  }
  const close = async () => {
    await act(async () => { root.unmount() })
    window.HTMLElement.prototype.getBoundingClientRect = original
    Object.defineProperty(window, "innerHeight", { value: height, configurable: true })
    anchor.remove()
  }
  return { style, move, close }
}

test("a popover with room below opens under its anchor, and follows it when the page scrolls", async () => {
  const { style, move, close } = await open({ top: 100, left: 40 }, { width: 300, height: 200 })
  assert.deepEqual([style().top, style().left, style().maxHeight], ["128px", "40px", ""])
  await move({ top: 60, left: 40 })
  assert.equal(style().top, "88px")
  await close()
})

test("a popover near the window's bottom edge opens over its anchor", async () => {
  const { style, close } = await open({ top: 500, left: 40 }, { width: 300, height: 200 })
  assert.deepEqual([style().top, style().maxHeight], ["292px", ""])
  await close()
})

test("a popover is kept inside the window's left and right edges", async () => {
  const right = await open({ top: 100, left: 900 }, { width: 300, height: 200 })
  assert.equal(right.style().left, `${window.innerWidth - 308}px`)
  await right.close()
  const left = await open({ top: 100, left: -50 }, { width: 300, height: 200 })
  assert.equal(left.style().left, "8px")
  await left.close()
})

test("a popover too tall for either side takes the larger one and scrolls", async () => {
  const under = await open({ top: 200, left: 40 }, { width: 300, height: 900 })
  assert.deepEqual([under.style().top, under.style().maxHeight, under.style().overflowY], ["228px", "384px", "auto"])
  await under.close()
  const over = await open({ top: 400, left: 40 }, { width: 300, height: 900 })
  assert.deepEqual([over.style().top, over.style().maxHeight, over.style().overflowY], ["8px", "384px", "auto"])
  await over.close()
})

test("a popover by an anchor that fills the window covers it, with a scroll of its own", async () => {
  const anchor = await open({ top: -10, left: 40 }, { width: 300, height: 900 })
  await anchor.move({ top: 30, left: 40 })
  assert.deepEqual([anchor.style().top, anchor.style().maxHeight], ["58px", "554px"])
  await anchor.close()
})
