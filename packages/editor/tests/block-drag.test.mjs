// Dragging a block by the toolbar's grip: native drag and drop, a line between blocks while over the
// editor, one undoable edit on drop, and nothing changed when it is cancelled.
import { test } from "node:test"
import assert from "node:assert/strict"
import { act, lexicalOf, mount, settle } from "./dom.mjs"

const { $getRoot } = await import("lexical")

const textNode = (text) => ({ type: "text", version: 1, text, format: 0, style: "", mode: "normal", detail: 0 })
const block = { version: 1, format: "", indent: 0, direction: null, textFormat: 0, textStyle: "" }
const para = (text) => ({ type: "paragraph", ...block, children: [textNode(text)] })
const doc = (...children) => ({ root: { type: "root", version: 1, format: "", indent: 0, direction: null, children } })
const words = (saved) => saved.at(-1).root.children.map((node) => node.children.map((c) => c.text).join(""))

/** jsdom lays nothing out: each paragraph gets a 40px box, 50px apart, by its text; the editor is 400px wide. */
const TOPS = { one: 0, two: 50, three: 100 }
function layOut() {
  const original = window.HTMLElement.prototype.getBoundingClientRect
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    const top = TOPS[this.textContent]
    const isBlock = this.classList.contains("su-rt-p") && top !== undefined
    const box = isBlock ? { top, bottom: top + 40, left: 0, right: 400, width: 400, height: 40 } : { top: 0, bottom: 0, left: 0, right: 400, width: 400, height: 0 }
    return { x: box.left, y: box.top, ...box, toJSON() { return this } }
  }
  return () => { window.HTMLElement.prototype.getBoundingClientRect = original }
}

/** The stand-in for the browser's DataTransfer: it keeps what is set and gives it back. */
function transfer() {
  const data = new Map()
  return { effectAllowed: "", dropEffect: "", types: [], setData: (type, value) => { data.set(type, value) }, getData: (type) => data.get(type) ?? "" }
}

async function fire(target, type, dataTransfer, init = {}) {
  const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, ...init })
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer })
  await act(async () => { target.dispatchEvent(event) })
  return event
}

async function focusBlock(host, index) {
  await act(async () => {
    const editor = lexicalOf(host)
    const root = editor.getRootElement()
    root.tabIndex = 0
    root.focus()
    editor.update(() => { $getRoot().getChildAtIndex(index).selectStart() })
  })
  await settle()
}

const grip = () => document.querySelector("[aria-label='Drag to move block']")
const line = () => document.querySelector(".su-richtext-drop-line")
const surface = (host) => host.querySelector("[contenteditable]")

async function mountThree(saved) {
  const mounted = await mount({ value: doc(para("one"), para("two"), para("three")), onChange: (json) => saved.push(json) })
  await settle()
  await focusBlock(mounted.host, 0)
  return mounted
}

test("dragging the grip over the editor shows a line between blocks, and dropping moves the block there", async () => {
  const unlay = layOut()
  const saved = []
  const { host, unmount } = await mountThree(saved)
  try {
    const data = transfer()
    await fire(grip(), "dragstart", data)
    assert.equal(data.getData("application/x-supatype-block"), lexicalOf(host).getEditorState().read(() => $getRoot().getFirstChild().getKey()), "the block's key travels with the drag")
    const over = await fire(surface(host), "dragover", data, { clientY: 95 })
    assert.equal(over.defaultPrevented, true, "dropping is allowed")
    assert.equal(line().style.top, "94px", "the line sits in the gap before the third block")
    await fire(surface(host), "drop", data, { clientY: 95 })
    assert.deepEqual(words(saved), ["two", "one", "three"])
    assert.equal(line(), null, "the line goes with the drop")
  } finally { unlay(); await unmount() }
})

test("a drop below the last block moves the block to the end, and one undo puts it back", async () => {
  const unlay = layOut()
  const saved = []
  const { host, unmount } = await mountThree(saved)
  try {
    const data = transfer()
    await fire(grip(), "dragstart", data)
    await fire(surface(host), "drop", data, { clientY: 500 })
    assert.deepEqual(words(saved), ["two", "three", "one"])
    await act(async () => { lexicalOf(host).dispatchCommand((await import("lexical")).UNDO_COMMAND, undefined) })
    await settle()
    assert.deepEqual(words(saved), ["one", "two", "three"], "the whole move is one undo")
  } finally { unlay(); await unmount() }
})

test("ending the drag outside the editor, or pressing Escape, moves nothing and clears the line", async () => {
  const unlay = layOut()
  const saved = []
  const { host, unmount } = await mountThree(saved)
  try {
    const data = transfer()
    await fire(grip(), "dragstart", data)
    await fire(surface(host), "dragover", data, { clientY: 95 })
    assert.ok(line())
    await fire(grip(), "dragend", data)
    assert.equal(line(), null)
    assert.equal(saved.length, 0, "no edit was made")
    await fire(grip(), "dragstart", data)
    await fire(surface(host), "dragover", data, { clientY: 95 })
    await act(async () => { document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })) })
    assert.equal(line(), null, "Escape cancels")
    await fire(surface(host), "drop", data, { clientY: 95 })
    assert.equal(saved.length, 0, "a drop after cancelling is not ours, so nothing moves")
  } finally { unlay(); await unmount() }
})

test("a drag that did not start at the grip is left to the editor", async () => {
  const saved = []
  const { host, unmount } = await mountThree(saved)
  const over = await fire(surface(host), "dragover", transfer(), { clientY: 95 })
  assert.equal(line(), null)
  assert.equal(over.defaultPrevented, false)
  await unmount()
})
