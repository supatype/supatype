// The editor drawn as part of a page (variant "document"): its formatting toolbar and its "+ Add block"
// show only while it has focus, the toolbar sticks under the host's bar, and the floating block
// toolbar never covers the text of the block above its own.
import { test } from "node:test"
import assert from "node:assert/strict"
import { act, lexicalOf, mount, settle } from "./dom.mjs"

const { $getRoot } = await import("lexical")

const textNode = (text) => ({ type: "text", version: 1, text, format: 0, style: "", mode: "normal", detail: 0 })
const block = { version: 1, format: "", indent: 0, direction: null, textFormat: 0, textStyle: "" }
const para = (text) => ({ type: "paragraph", ...block, children: [textNode(text)] })
const doc = (...children) => ({ root: { type: "root", version: 1, format: "", indent: 0, direction: null, children } })

const formatting = () => document.querySelector("[role=toolbar][aria-label='Formatting']")
const appender = (host) => host.querySelector("button[aria-label='Add block at the end']")
const bar = () => document.querySelector("[role=toolbar][aria-label='Block']")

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

test("a document editor shows its Add block only while it has focus", async () => {
  const { host, unmount } = await mount({ value: doc(para("one")), variant: "document" })
  await settle()
  assert.equal(appender(host), null, "no appender before focus")
  await focusBlock(host, 0)
  assert.ok(appender(host), "the appender shows with focus")
  await act(async () => { host.querySelector("[contenteditable]").blur() })
  await settle()
  assert.equal(appender(host), null)
  await unmount()
})

test("a floating toolbar has no fixed row, and puts the text formats in the block bar", async () => {
  const { host, unmount } = await mount({ value: doc(para("one")), toolbar: "floating" })
  await settle()
  assert.equal(formatting(), null, "no formatting row")
  await focusBlock(host, 0)
  assert.equal(formatting(), null, "still none with focus")
  for (const label of ["Bold", "Italic", "Link", "More text formatting"]) assert.ok(bar()?.querySelector("[aria-label='" + label + "']"), label + " is in the block bar")
  await unmount()
})

test("the fixed toolbar keeps its row and leaves the block bar without text formats", async () => {
  const { host, unmount } = await mount({ value: doc(para("one")) })
  await focusBlock(host, 0)
  assert.ok(formatting())
  assert.equal(bar()?.querySelector("[aria-label='Link']"), null)
  await unmount()
})

test("Bold in the floating bar formats the selected text", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: doc(para("one")), toolbar: "floating", onChange: (json) => saved.push(json) })
  await act(async () => {
    const editor = lexicalOf(host)
    const root = editor.getRootElement()
    root.tabIndex = 0
    root.focus()
    editor.update(() => { $getRoot().getChildAtIndex(0).getFirstChild().select(0, 3) })
  })
  await settle()
  await act(async () => { bar().querySelector("[aria-label='Bold']").click() })
  await settle()
  assert.equal(saved.at(-1).root.children[0].children[0].format & 1, 1, "the text is bold")
  await unmount()
})

test("the default editor keeps its toolbar and appender in view", async () => {
  const { host, unmount } = await mount({ value: doc(para("one")) })
  await settle()
  assert.ok(host.querySelector("[role=toolbar][aria-label='Formatting']"))
  assert.ok(appender(host))
  await unmount()
})

/** jsdom lays nothing out: each paragraph is 40px tall at the top its text names. */
function layOut(tops) {
  const original = window.HTMLElement.prototype.getBoundingClientRect
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    const top = tops[this.textContent]
    const isBlock = this.classList.contains("su-rt-p") && top !== undefined
    const box = isBlock ? { top, bottom: top + 40, left: 0, right: 400, width: 400, height: 40 } : { top: 0, bottom: 0, left: 0, right: 400, width: 400, height: 0 }
    return { x: box.left, y: box.top, ...box, toJSON() { return this } }
  }
  return () => { window.HTMLElement.prototype.getBoundingClientRect = original }
}

test("the block toolbar sits inside its block when the gap above is too small to hold it", async () => {
  const restore = layOut({ one: 100, two: 146 })
  try {
    const { host, unmount } = await mount({ value: doc(para("one"), para("two")) })
    await focusBlock(host, 1)
    const style = bar().parentElement.style
    assert.equal(style.transform, "", "it is not lifted over the block above")
    assert.equal(Number.parseFloat(style.top) >= 146, true, `the bar starts at ${style.top}, above its block's top of 146`)
    await unmount()
  } finally { restore() }
})

test("the block toolbar sits in the gap above its block when there is room", async () => {
  const restore = layOut({ one: 100, two: 260 })
  try {
    const { host, unmount } = await mount({ value: doc(para("one"), para("two")) })
    await focusBlock(host, 1)
    assert.equal(bar().parentElement.style.transform, "translateY(-100%)")
    await unmount()
  } finally { restore() }
})

test("the editor tells the host how to open its insert menu while it has focus", async () => {
  const reports = []
  const { host, unmount } = await mount({ value: doc(para("one")), onInserter: (open) => reports.push(open) })
  await settle()
  assert.equal(reports.at(-1) ?? null, null, "nothing to open before focus")
  await focusBlock(host, 0)
  const open = reports.at(-1)
  assert.equal(typeof open, "function", "an opener once focused")
  await act(async () => { open() })
  await settle()
  assert.ok(document.querySelector("[role=listbox], [role=menu]"), "the insert menu opens")
  await unmount()
})
