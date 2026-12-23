// Adding blocks without the slash: a plus at the right end of an empty line that holds the caret,
// and "+ Add block" under the last block. Both open the insert menu, and neither takes focus off the text.
import { test } from "node:test"
import assert from "node:assert/strict"
import { act, lexicalOf, mount, settle } from "./dom.mjs"

const { $getRoot } = await import("lexical")

const textNode = (text) => ({ type: "text", version: 1, text, format: 0, style: "", mode: "normal", detail: 0 })
const block = { version: 1, format: "", indent: 0, direction: null, textFormat: 0, textStyle: "" }
const para = (text) => ({ type: "paragraph", ...block, children: text === "" ? [] : [textNode(text)] })
const doc = (...children) => ({ root: { type: "root", version: 1, format: "", indent: 0, direction: null, children } })
const kinds = (saved) => saved.at(-1).root.children.map((node) => node.type === "paragraph" ? `p:${node.children.map((c) => c.text).join("")}` : node.type)

const plus = () => document.querySelector("button[aria-label='Add block']")
const appender = (host) => host.querySelector("button[aria-label='Add block at the end']")
const menu = () => document.querySelector("[role=menu][aria-label='Insert']")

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

async function pick(label) {
  const item = [...menu().querySelectorAll("[role=menuitem]")].find((el) => el.textContent === label)
  await act(async () => { item.click() })
  await settle()
}

test("an empty line that holds the caret has a plus, and a line with words does not", async () => {
  const { host, unmount } = await mount({ value: doc(para("one"), para("")) })
  await settle()
  await focusBlock(host, 0)
  assert.equal(plus(), null, "no plus on a line with words")
  await focusBlock(host, 1)
  assert.ok(plus(), "a plus on the empty line")
  assert.equal(host.contains(plus()), false, "it is drawn over the page, not inside the editable text")
  await unmount()
})

test("pressing the empty line's plus lists what can be inserted, and the pick goes into that line", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: doc(para("one"), para("")), onChange: (json) => saved.push(json) })
  await settle()
  await focusBlock(host, 1)
  const down = new window.MouseEvent("mousedown", { bubbles: true, cancelable: true })
  plus().dispatchEvent(down)
  assert.equal(down.defaultPrevented, true, "a press does not move the caret off the line")
  await act(async () => { plus().click() })
  await settle()
  assert.ok(menu(), "the insert menu opens")
  await pick("Heading 1")
  assert.deepEqual(kinds(saved), ["p:one", "heading"], "the empty line became the heading, with no extra line")
  await unmount()
})

test("the appender sits below the last block and adds a block after it", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: doc(para("one"), para("two")), onChange: (json) => saved.push(json) })
  await settle()
  assert.ok(appender(host), "the appender shows without focus")
  assert.match(appender(host).textContent, /Add block/)
  const editable = host.querySelector("[contenteditable]")
  assert.equal(editable.contains(appender(host)), false, "it is outside the editable text")
  assert.equal(Boolean(editable.compareDocumentPosition(appender(host)) & window.Node.DOCUMENT_POSITION_FOLLOWING), true, "and after it")
  const down = new window.MouseEvent("mousedown", { bubbles: true, cancelable: true })
  appender(host).dispatchEvent(down)
  assert.equal(down.defaultPrevented, true)
  await act(async () => { appender(host).click() })
  await settle()
  await pick("Quote")
  assert.deepEqual(kinds(saved), ["p:one", "p:two", "quote"])
  await unmount()
})

test("the appender works on an empty document, and a read only editor has none", async () => {
  const saved = []
  const { host, render, unmount } = await mount({ onChange: (json) => saved.push(json) })
  await settle()
  await act(async () => { appender(host).click() })
  await settle()
  await pick("Divider")
  assert.equal(saved.at(-1).root.children.some((node) => node.type === "horizontalrule"), true)
  await render({ editable: false })
  await settle()
  assert.equal(appender(host), null)
  assert.equal(plus(), null)
  await unmount()
})

test("the appender is drawn by the AppendButton part, so a host can give it its own look", async () => {
  const { createElement } = await import("react")
  const { editorPackage } = await import("./dom.mjs")
  const AppendButton = ({ label, onClick, children }) => createElement("button", { type: "button", "aria-label": label, "data-append-part": "", onClick }, children)
  const parts = { ...editorPackage.defaultEditorParts, AppendButton }
  const { host, unmount } = await mount({ value: doc(para("one")), parts })
  await settle()
  assert.ok(appender(host)?.hasAttribute("data-append-part"), "the part draws the appender")
  await unmount()
})

const blockNode = (type, data) => ({ type: "supatype-block", version: 1, block: { type, data } })

test("in a document ending with a block drawn by the host, the appender opens the insert menu with focus inside that block", async () => {
  const { createElement } = await import("react")
  const renderBlock = ({ block }) => createElement("input", { "aria-label": "Callout text", defaultValue: String(block.data.text ?? "") })
  const value = doc(para("one"), blockNode("callout", { text: "hi" }))
  const { host, unmount } = await mount({ value, variant: "document", toolbar: "floating", blockTypes: [{ name: "callout", label: "Callout" }], renderBlock })
  await settle()
  const input = host.querySelector("input[aria-label='Callout text']")
  await act(async () => { input.focus() })
  await settle()
  assert.ok(appender(host), "the appender shows while focus is inside the block")
  const down = new window.MouseEvent("mousedown", { bubbles: true, cancelable: true })
  appender(host).dispatchEvent(down)
  assert.equal(down.defaultPrevented, true)
  await act(async () => { appender(host).click() })
  await settle()
  assert.ok(menu(), "the insert menu opens")
  await unmount()
})
