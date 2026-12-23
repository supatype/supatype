// A block's menu: move a block up or down, duplicate it, delete it, or turn it into another kind.
// It opens from the block toolbar's More button and from the toolbar's Block actions button for the
// block the caret is in, so the keyboard reaches it too.
import { test } from "node:test"
import assert from "node:assert/strict"
import { act, lexicalOf, mount, settle } from "./dom.mjs"

const { $createNodeSelection, $getRoot, $setSelection } = await import("lexical")

const textNode = (text) => ({ type: "text", version: 1, text, format: 0, style: "", mode: "normal", detail: 0 })
const block = { version: 1, format: "", indent: 0, direction: null, textFormat: 0, textStyle: "" }
const para = (text) => ({ type: "paragraph", ...block, children: [textNode(text)] })
const image = { type: "image", version: 1, src: "https://x.test/a.jpg", altText: "A door", bucket: "images", path: "a.jpg" }
const doc = (...children) => ({ root: { type: "root", version: 1, format: "", indent: 0, direction: null, children } })

const menu = () => document.querySelector("[role=menu][aria-label='Block actions']")
const entries = () => [...(menu()?.querySelectorAll("[role=menuitem]") ?? [])].map((item) => item.textContent)
const toolButton = (host, label) => host.querySelector(`[role=toolbar] button[aria-label='${label}']`)
const words = (saved) => saved.at(-1).root.children.map((node) => node.children?.map((c) => c.text ?? "").join("") ?? node.type)

async function key(name) {
  await act(async () => { menu().parentElement.dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true })) })
  await settle()
}

/** Puts the caret in block `index` of the document and opens its menu from the toolbar. */
async function openMenuAt(host, index) {
  const editor = lexicalOf(host)
  await act(async () => {
    editor.focus()
    editor.update(() => { $getRoot().getChildAtIndex(index).selectStart() })
  })
  await settle()
  await act(async () => { toolButton(host, "Block actions").click() })
  await settle()
}

async function pick(label) {
  const item = [...menu().querySelectorAll("[role=menuitem]")].find((el) => el.textContent === label)
  await act(async () => { item.click() })
  await settle()
}

test("the menu offers each move the block can make, and each kind it is not", async () => {
  const { host, unmount } = await mount({ value: doc(para("one"), para("two"), para("three")) })
  await openMenuAt(host, 1)
  assert.deepEqual(entries(), [
    "Move up", "Move down", "Duplicate", "Delete",
    "Turn into heading 1", "Turn into heading 2", "Turn into heading 3", "Turn into bullet list",
    "Turn into numbered list", "Turn into quote", "Turn into code block",
  ])
  await key("Escape")
  assert.equal(menu(), null)
  await openMenuAt(host, 0)
  assert.equal(entries().includes("Move up"), false, "the first block cannot move up")
  await unmount()
})

test("moving a block up and down, from the keyboard", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: doc(para("one"), para("two"), para("three")), onChange: (json) => saved.push(json) })
  await openMenuAt(host, 1)
  await key("Enter")
  assert.deepEqual(words(saved), ["two", "one", "three"])
  await openMenuAt(host, 1)
  await key("ArrowDown")
  await key("Enter")
  assert.deepEqual(words(saved), ["two", "three", "one"])
  await unmount()
})

test("duplicating a block copies all it holds, and deleting the last block leaves an empty line", async () => {
  const saved = []
  const quote = { type: "quote", ...block, children: [{ ...textNode("said "), format: 1 }, textNode("plainly")] }
  const { host, unmount } = await mount({ value: doc(quote), onChange: (json) => saved.push(json) })
  await openMenuAt(host, 0)
  await pick("Duplicate")
  const [first, second] = saved.at(-1).root.children
  assert.deepEqual(second, first)
  assert.equal(first.children.length, 2)
  await openMenuAt(host, 1)
  await pick("Delete")
  await openMenuAt(host, 0)
  await pick("Delete")
  assert.deepEqual(saved.at(-1).root.children.map((node) => [node.type, node.children.length]), [["paragraph", 0]])
  await unmount()
})

test("turning a block into a heading keeps its words", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: doc(para("one"), para("two")), onChange: (json) => saved.push(json) })
  await openMenuAt(host, 1)
  await pick("Turn into heading 2")
  assert.deepEqual(saved.at(-1).root.children.map((node) => node.tag ?? node.type), ["paragraph", "h2"])
  assert.deepEqual(words(saved), ["one", "two"])
  await unmount()
})

test("a selected image can be moved but not turned into text", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: doc(image, para("after")), onChange: (json) => saved.push(json) })
  const editor = lexicalOf(host)
  await act(async () => {
    editor.focus()
    editor.update(() => {
      const selection = $createNodeSelection()
      selection.add($getRoot().getFirstChild().getKey())
      $setSelection(selection)
    })
  })
  await settle()
  await act(async () => { toolButton(host, "Block actions").click() })
  await settle()
  assert.deepEqual(entries(), ["Move down", "Duplicate", "Delete"])
  await pick("Move down")
  assert.deepEqual(saved.at(-1).root.children.map((node) => node.type), ["paragraph", "image"])
  await unmount()
})

test("turning a list into paragraphs turns every item, not just the first", async () => {
  const saved = []
  const item = (text, value) => ({ type: "listitem", ...block, value, checked: undefined, children: [textNode(text)] })
  const list = { type: "list", ...block, listType: "bullet", start: 1, tag: "ul", children: [item("one", 1), item("two", 2), item("three", 3)] }
  const { host, unmount } = await mount({ value: doc(list), onChange: (json) => saved.push(json) })
  await openMenuAt(host, 0)
  await pick("Turn into paragraph")
  assert.deepEqual(saved.at(-1).root.children.map((node) => node.type), ["paragraph", "paragraph", "paragraph"])
  assert.deepEqual(words(saved), ["one", "two", "three"])
  await unmount()
})

const menuBox = () => menu().parentElement

test("the menu opens over the page, so the editor's box cannot cut it off", async () => {
  const { host, unmount } = await mount({ value: doc(para("one"), para("two")) })
  await openMenuAt(host, 0)
  assert.equal(menu() !== null, true, "the menu opened")
  assert.equal(host.contains(menu()), false, "the menu is outside the editor")
  assert.equal(menuBox().style.position, "fixed")
  await key("Escape")
  await unmount()
})

test("a menu opened near the bottom of the window moves up to fit", async () => {
  const rect = (top, height) => ({ x: 40, y: top, top, left: 40, right: 640, bottom: top + height, width: 600, height, toJSON() { return this } })
  const original = window.HTMLElement.prototype.getBoundingClientRect
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    return this.classList.contains("su-richtext-block-menu") ? rect(0, 300) : rect(700, 20)
  }
  try {
    const { host, unmount } = await mount({ value: doc(para("one"), para("two")) })
    await openMenuAt(host, 1)
    const top = Number.parseFloat(menuBox().style.top)
    assert.equal(top + 300 <= window.innerHeight, true, `the menu runs from ${top} to ${top + 300}, past the window's ${window.innerHeight}`)
    assert.equal(Number.parseFloat(menuBox().style.left) > 40, true, "the menu sits right of the editor's left edge")
    await key("Escape")
    await unmount()
  } finally {
    window.HTMLElement.prototype.getBoundingClientRect = original
  }
})

/** Makes every block's box the one `box()` returns, and the menu's 100 high, until `restore`. */
function fakeRects(box) {
  const original = window.HTMLElement.prototype.getBoundingClientRect
  const rect = (top, height) => ({ x: 40, y: top, top, left: 40, right: 640, bottom: top + height, width: 600, height, toJSON() { return this } })
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    return this.classList.contains("su-richtext-block-menu") ? rect(0, 100) : box(this, rect)
  }
  return () => { window.HTMLElement.prototype.getBoundingClientRect = original }
}

test("scrolling the page moves the menu with its block, and scrolling the menu changes nothing", async () => {
  let blockTop = 100
  const restore = fakeRects((el, rect) => rect(el.closest("[contenteditable]") === null ? 0 : blockTop, 20))
  try {
    const { host, unmount } = await mount({ value: doc(para("one"), para("two")) })
    await openMenuAt(host, 0)
    assert.equal(Number.parseFloat(menuBox().style.top), 100)
    blockTop = 150
    await act(async () => { menu().dispatchEvent(new window.Event("scroll")) })
    await settle()
    assert.equal(Number.parseFloat(menuBox().style.top), 100, "scrolling the menu's own list moves nothing")
    await act(async () => { window.dispatchEvent(new window.Event("scroll")) })
    await settle()
    assert.equal(menu() !== null, true, "scrolling the page keeps it open")
    assert.equal(Number.parseFloat(menuBox().style.top), 150, "and it follows its block")
    await act(async () => { window.dispatchEvent(new window.Event("resize")) })
    assert.equal(menu() !== null, true, "resizing keeps it open too")
    await unmount()
  } finally { restore() }
})

test("the menu closes when its block scrolls out of the window or goes", async () => {
  let blockTop = 100
  const restore = fakeRects((el, rect) => rect(el.closest("[contenteditable]") === null ? 0 : blockTop, 20))
  try {
    const { host, unmount } = await mount({ value: doc(para("one"), para("two")) })
    await openMenuAt(host, 0)
    blockTop = window.innerHeight + 500
    await act(async () => { window.dispatchEvent(new window.Event("scroll")) })
    await settle()
    assert.equal(menu() === null, true, "a block fully out of the window closes it")
    blockTop = 100
    await openMenuAt(host, 0)
    await act(async () => { lexicalOf(host).update(() => { $getRoot().getChildAtIndex(0).remove() }) })
    await act(async () => { window.dispatchEvent(new window.Event("scroll")) })
    await settle()
    assert.equal(menu() === null, true, "a block that was removed closes it")
    await unmount()
  } finally { restore() }
})

test("the menu from the appender opens under the appender, not over the last block", async () => {
  const restore = fakeRects((el, rect) => (el.querySelector("[aria-label='Add block at the end']") !== null ? rect(300, 40) : rect(100, 20)))
  try {
    const { host, unmount } = await mount({ value: doc(para("one")) })
    await act(async () => { host.querySelector("[aria-label='Add block at the end']").click() })
    await settle()
    const top = Number.parseFloat(document.querySelector("[role=menu][aria-label='Insert']").parentElement.style.top)
    assert.equal(top >= 340, true, `the menu starts at ${top}, above the appender's bottom edge at 340`)
    await unmount()
  } finally { restore() }
})
