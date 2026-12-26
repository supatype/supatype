// The block toolbar: a small bar above the top-level block that holds the caret or is the selected
// node, with its kind, a grip to drag it by, Move up and down, and More. The old side gutter and
// hover handle are gone.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { createElement } from "react"
import { act, lexicalOf, mount, pkgDir, settle } from "./dom.mjs"

const { $createNodeSelection, $getRoot, $setSelection } = await import("lexical")

const textNode = (text) => ({ type: "text", version: 1, text, format: 0, style: "", mode: "normal", detail: 0 })
const block = { version: 1, format: "", indent: 0, direction: null, textFormat: 0, textStyle: "" }
const para = (text) => ({ type: "paragraph", ...block, children: [textNode(text)] })
const doc = (...children) => ({ root: { type: "root", version: 1, format: "", indent: 0, direction: null, children } })
const heroNode = { type: "supatype-block", version: 1, block: { type: "hero", data: {} } }

const bar = () => document.querySelector("[role=toolbar][aria-label='Block']")
const barButton = (label) => bar()?.querySelector(`[aria-label='${label}']`)
const menu = (name) => document.querySelector(`[role=menu][aria-label='${name}']`)
const words = (saved) => saved.at(-1).root.children.map((node) => node.children?.map((c) => c.text ?? "").join("") ?? node.type)

/** Focuses the editor with the caret in block `index`. */
async function caretAt(host, index) {
  await act(async () => {
    const editor = lexicalOf(host)
    const root = editor.getRootElement()
    root.tabIndex = 0 // jsdom focuses only elements that can take focus
    root.focus()
    editor.update(() => { $getRoot().getChildAtIndex(index).selectStart() })
  })
  await settle()
}

test("the gutter and the side hover handle are gone", async () => {
  const { host, unmount } = await mount({ value: doc(para("one")) })
  await settle()
  assert.equal(host.querySelector(".su-richtext-block-handle"), null)
  assert.equal(document.querySelector(".su-richtext-block-handle"), null)
  const css = readFileSync(join(pkgDir, "dist/styles.css"), "utf8")
  assert.doesNotMatch(css, /block-handle|gutter|3rem/)
  await unmount()
})

test("the toolbar shows over the block that holds the caret, named for its kind", async () => {
  const { host, unmount } = await mount({ value: doc(para("one"), para("two")) })
  await settle()
  assert.equal(bar(), null, "nothing before the editor is focused")
  await caretAt(host, 1)
  assert.ok(bar(), "the bar shows with the caret in a block")
  assert.equal(host.contains(bar()), false, "it is portaled out of the editor")
  assert.equal(bar().parentElement.style.position, "fixed")
  assert.match(bar().textContent, /Paragraph/)
  await unmount()
})

test("the toolbar is not there in a read only editor, and goes when the editor loses focus", async () => {
  const { host, render, unmount } = await mount({ value: doc(para("one")) })
  await caretAt(host, 0)
  assert.ok(bar())
  await act(async () => { host.querySelector("[contenteditable]").blur() })
  await settle()
  assert.equal(bar(), null, "blurring the editor hides the bar")
  await render({ value: doc(para("one")), editable: false })
  await settle()
  assert.equal(bar(), null)
  await unmount()
})

test("Move up and Move down move the block, and are off at the ends", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: doc(para("one"), para("two"), para("three")), onChange: (json) => saved.push(json) })
  await caretAt(host, 1)
  await act(async () => { barButton("Move up").click() })
  await settle()
  assert.deepEqual(words(saved), ["two", "one", "three"])
  assert.equal(barButton("Move up").disabled, true, "the first block cannot move up")
  await caretAt(host, 0)
  await act(async () => { barButton("Move down").click() })
  await settle()
  assert.deepEqual(words(saved), ["one", "two", "three"])
  await caretAt(host, 2)
  assert.equal(barButton("Move down").disabled, true, "the last block cannot move down")
  await unmount()
})

test("More opens the block actions menu", async () => {
  const { host, unmount } = await mount({ value: doc(para("one"), para("two")) })
  await caretAt(host, 0)
  await act(async () => { barButton("More block actions").click() })
  await settle()
  assert.ok(menu("Block actions"), "the existing block menu opens")
  assert.ok([...menu("Block actions").querySelectorAll("[role=menuitem]")].some((item) => item.textContent === "Duplicate"))
  await unmount()
})

test("the kind button lists the kinds to turn into, and picking one turns the block", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: doc(para("one"), para("two")), onChange: (json) => saved.push(json) })
  await caretAt(host, 1)
  await act(async () => { bar().querySelector("button[aria-label^='Paragraph']").click() })
  await settle()
  const items = [...menu("Turn into").querySelectorAll("[role=menuitem]")]
  assert.equal(items.some((item) => item.textContent === "Turn into paragraph"), false, "its own kind is left out")
  await act(async () => { items.find((item) => item.textContent === "Turn into heading 2").click() })
  await settle()
  assert.deepEqual(saved.at(-1).root.children.map((node) => node.type), ["paragraph", "heading"])
  assert.match(bar().textContent, /Heading 2/, "the bar names the new kind")
  await unmount()
})

test("the toolbar mousedown keeps the selection, so pressing it does not move focus off the text", async () => {
  const { host, unmount } = await mount({ value: doc(para("one")) })
  await caretAt(host, 0)
  for (const button of bar().querySelectorAll("button")) {
    const event = new window.MouseEvent("mousedown", { bubbles: true, cancelable: true })
    button.dispatchEvent(event)
    const isGrip = button.getAttribute("aria-label") === "Drag to move block"
    assert.equal(event.defaultPrevented, !isGrip, `${button.getAttribute("aria-label")}: the grip is left alone, so a browser can start the drag`)
  }
  await unmount()
})

test("the toolbar shows for a selected block node, which has no text kinds to turn into", async () => {
  const { host, unmount } = await mount({ value: doc(para("one"), heroNode), blockTypes: [{ name: "hero", label: "Hero banner", icon: "★" }] })
  const editor = lexicalOf(host)
  await settle()
  await act(async () => {
    editor.update(() => {
      const selection = $createNodeSelection()
      selection.add($getRoot().getChildAtIndex(1).getKey())
      $setSelection(selection)
    })
  })
  await settle()
  assert.ok(bar(), "a selected block node shows the bar even without focus")
  assert.match(bar().textContent, /Hero banner/)
  assert.equal(bar().querySelector("button[aria-label='Hero banner']").disabled, true, "a block node is not a text kind")
  await unmount()
})

test("the grip is draggable, shows a grab cursor inline, and a host's part can replace it", async () => {
  const { host, unmount } = await mount({ value: doc(para("one")) })
  await caretAt(host, 0)
  const grip = barButton("Drag to move block")
  assert.equal(grip.draggable, true)
  assert.equal(grip.style.cursor, "grab", "the cursor is set inline so no host stylesheet overrides it")
  await unmount()
  const DragHandle = ({ label, children, onDragStart, onDragEnd }) =>
    createElement("span", { draggable: true, "aria-label": label, "data-custom": "yes", onDragStart, onDragEnd }, children)
  const custom = await mount({ value: doc(para("one")), parts: { DragHandle } })
  await caretAt(custom.host, 0)
  assert.equal(barButton("Drag to move block").getAttribute("data-custom"), "yes")
  await custom.unmount()
})
