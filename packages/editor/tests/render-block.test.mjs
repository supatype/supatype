// Block nodes drawn by the host (`renderBlock`) and reported to the host (`onSelectBlock`): the body
// sits in a frame, pressing the frame selects the node, keys typed in the body's fields stay there,
// and a host that takes selection never gets the fields popover.
import { test } from "node:test"
import assert from "node:assert/strict"
import { createElement } from "react"
import { act, lexicalOf, mount, settle, typeInEditor } from "./dom.mjs"

const { $createNodeSelection, $getRoot, $setSelection, KEY_ENTER_COMMAND, SKIP_DOM_SELECTION_TAG } = await import("lexical")

const textNode = (text) => ({ type: "text", version: 1, text, format: 0, style: "", mode: "normal", detail: 0 })
const para = (text) => ({ type: "paragraph", version: 1, format: "", indent: 0, direction: null, textFormat: 0, textStyle: "", children: text === "" ? [] : [textNode(text)] })
const blockNode = (type, data) => ({ type: "supatype-block", version: 1, block: { type, data } })
const docOf = (...children) => ({ root: { type: "root", version: 1, format: "", indent: 0, direction: null, children } })
const TYPES = [{ name: "hero", label: "Hero banner", icon: "★" }, { name: "cta", label: "Call to action" }]
const HERO = blockNode("hero", { heading: "Welcome" })
const THEME = { block: "frame", blockSelected: "frame-on", paragraph: "p" }

/** A body with one text field that writes `heading`, and a plain button. */
const renderBlock = ({ block, selected, editable, onChange }) =>
  createElement("div", { "data-body": "yes" },
    createElement("input", {
      "aria-label": "Heading",
      readOnly: !editable,
      value: typeof block.data.heading === "string" ? block.data.heading : "",
      onChange: (event) => { onChange({ ...block, data: { ...block.data, heading: event.target.value } }) },
    }),
    createElement("button", { type: "button" }, "Go"),
    selected ? createElement("span", { "data-selected": "yes" }, "selected") : null)

/** The keys that delete, split or move a selected node, with the key codes Lexical reads. */
const KEYS = [["Backspace", 8], ["Delete", 46], ["Enter", 13], ["ArrowLeft", 37], ["ArrowUp", 38], ["ArrowRight", 39], ["ArrowDown", 40], ["a", 65]]

const frame = (host) => host.querySelector("[aria-label='Hero banner block']")
const input = (host) => host.querySelector("input[aria-label='Heading']")
const popover = () => document.querySelector("[role=dialog][aria-label$=' fields']")
const blocks = (saved) => saved.at(-1).root.children.filter((node) => node.type === "supatype-block")
const types = (editor) => editor.getEditorState().read(() => $getRoot().getChildren().map((node) => node.getType()))

async function click(element) {
  await act(async () => { element.click() })
  await settle()
}

async function selectNode(editor, index) {
  await act(async () => {
    editor.update(() => {
      const selection = $createNodeSelection()
      selection.add($getRoot().getChildAtIndex(index).getKey())
      $setSelection(selection)
    })
  })
  await settle()
}

async function type(target, value) {
  const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set
  await act(async () => {
    set.call(target, value)
    target.dispatchEvent(new window.Event("input", { bubbles: true }))
  })
  await settle()
}

test("renderBlock draws the body in a frame with the theme's block class, in place of the card", async () => {
  const { host, unmount } = await mount({ value: docOf(HERO), blockTypes: TYPES, renderBlock, theme: THEME })
  await settle()
  assert.equal(input(host).value, "Welcome")
  assert.ok(frame(host).classList.contains("frame"), "the frame carries the block class")
  assert.equal(frame(host).querySelector("strong"), null, "no summary card")
  assert.equal(frame(host).querySelector("[data-selected]"), null)
  await unmount()
})

test("pressing the frame selects the node, the body hears it, and a press on a field does not select", async () => {
  const { host, unmount } = await mount({ value: docOf(HERO), blockTypes: TYPES, renderBlock, theme: THEME })
  await settle()
  await click(input(host))
  assert.equal(frame(host).querySelector("[data-selected]"), null, "a press on an input is the input's")
  await click(host.querySelector("button"))
  assert.equal(frame(host).querySelector("[data-selected]"), null, "so is a press on a button")
  await click(frame(host))
  assert.ok(frame(host).querySelector("[data-selected]"), "a press on the frame selects")
  assert.ok(frame(host).classList.contains("frame-on"), "and the selected class shows")
  await unmount()
})

test("typing in the body writes the document, as an edit that leaves the page's selection alone", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: docOf(HERO), blockTypes: TYPES, renderBlock, onChange: (json) => saved.push(json) })
  await settle()
  const tags = []
  lexicalOf(host).registerUpdateListener(({ tags: next }) => { tags.push([...next]) })
  await type(input(host), "Hello there")
  assert.deepEqual(blocks(saved), [blockNode("hero", { heading: "Hello there" })])
  assert.equal(tags.some((list) => list.includes(SKIP_DOM_SELECTION_TAG)), true, "the edit carries the skip-selection tag")
  await unmount()
})

test("keys and typing in a body field never reach the editor: the node is not deleted, split or moved", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: docOf(para("before"), HERO, para("after")), blockTypes: TYPES, renderBlock, onChange: (json) => saved.push(json) })
  const editor = lexicalOf(host)
  await settle()
  await selectNode(editor, 1)
  const before = JSON.stringify(editor.getEditorState().toJSON())
  const field = input(host)
  for (const [key, keyCode] of KEYS) {
    for (const name of ["keydown", "keyup"]) {
      await act(async () => { field.dispatchEvent(new window.KeyboardEvent(name, { key, keyCode, bubbles: true, cancelable: true })) })
    }
  }
  await act(async () => { field.dispatchEvent(new window.InputEvent("beforeinput", { inputType: "insertText", data: "z", bubbles: true, cancelable: true })) })
  await settle()
  assert.deepEqual(types(editor), ["paragraph", "supatype-block", "paragraph"])
  assert.equal(JSON.stringify(editor.getEditorState().toJSON()), before, "the document is untouched")
  assert.equal(saved.length, 0, "no edit was reported")
  await unmount()
})

test("the same keys on the selected frame itself still reach the editor, so Backspace deletes the node", async () => {
  const { host, unmount } = await mount({ value: docOf(para("before"), HERO), blockTypes: TYPES, renderBlock })
  const editor = lexicalOf(host)
  await settle()
  await selectNode(editor, 1)
  await act(async () => { host.querySelector("[contenteditable]").dispatchEvent(new window.KeyboardEvent("keydown", { key: "Backspace", keyCode: 8, bubbles: true, cancelable: true })) })
  await settle()
  assert.equal(types(editor).includes("supatype-block"), false)
  await unmount()
})

test("a read only editor draws the body with editable false", async () => {
  const { host, unmount } = await mount({ value: docOf(HERO), blockTypes: TYPES, renderBlock, editable: false })
  await settle()
  assert.equal(input(host).readOnly, true)
  await unmount()
})

/** A recorder for onSelectBlock. */
function recorder() {
  const calls = []
  return { calls, onSelectBlock: (selected) => { calls.push(selected) } }
}

test("onSelectBlock hears the node selected, its entry changed, and null when none is selected", async () => {
  const { calls, onSelectBlock } = recorder()
  const { host, unmount } = await mount({ value: docOf(para("one"), HERO), blockTypes: TYPES, onSelectBlock })
  const editor = lexicalOf(host)
  await settle()
  assert.deepEqual(calls, [], "nothing is selected on load")
  await selectNode(editor, 1)
  assert.equal(calls.length, 1)
  const first = calls[0]
  assert.deepEqual(first.block, { type: "hero", data: { heading: "Welcome" } })
  assert.equal(typeof first.key, "string")
  await act(async () => { first.onChange({ type: "hero", data: { heading: "Changed" } }) })
  await settle()
  assert.equal(calls.length, 2, "again when the entry changes")
  assert.equal(calls[1].key, first.key)
  assert.deepEqual(calls[1].block.data, { heading: "Changed" })
  await act(async () => { editor.update(() => { $getRoot().getFirstChild().selectStart() }) })
  await settle()
  assert.equal(calls.length, 3)
  assert.equal(calls[2], null, "null once no block node is selected")
  await unmount()
})

test("onSelectBlock hears null when the editor goes away with a block selected", async () => {
  const { calls, onSelectBlock } = recorder()
  const { host, unmount } = await mount({ value: docOf(HERO), blockTypes: TYPES, onSelectBlock })
  await settle()
  await selectNode(lexicalOf(host), 0)
  await unmount()
  assert.equal(calls.at(-1), null)
})

test("a callback made anew on each render does not start the reporting over", async () => {
  const calls = []
  const { host, render, unmount } = await mount({ value: docOf(HERO), blockTypes: TYPES, onSelectBlock: (s) => { calls.push(s) } })
  await settle()
  await selectNode(lexicalOf(host), 0)
  await render({ value: docOf(HERO), blockTypes: TYPES, onSelectBlock: (s) => { calls.push(s) } })
  await settle()
  assert.equal(calls.length, 1, "no null and no repeat")
  await unmount()
})

test("with onSelectBlock the fields popover never opens: not on a click, and Enter tells the host again", async () => {
  const { calls, onSelectBlock } = recorder()
  const renderBlockFields = () => createElement("div", null, "fields")
  const { host, unmount } = await mount({ value: docOf(HERO), blockTypes: TYPES, renderBlockFields, onSelectBlock })
  const editor = lexicalOf(host)
  await settle()
  await click(frame(host))
  assert.equal(popover(), null, "a click opens no popover")
  assert.equal(frame(host).getAttribute("role"), "group", "the card is not a button")
  assert.equal(calls.length, 1, "the click selected the node, and the host was told")
  await act(async () => { editor.dispatchCommand(KEY_ENTER_COMMAND, new window.KeyboardEvent("keydown")) })
  await settle()
  assert.equal(popover(), null, "Enter opens no popover")
  assert.equal(calls.length, 2, "Enter tells the host again")
  await unmount()
})

test("with onSelectBlock a block inserted from the slash menu is selected and reported, and opens no popover", async () => {
  const { calls, onSelectBlock } = recorder()
  const renderBlockFields = () => createElement("div", null, "fields")
  const { host, unmount } = await mount({ blockTypes: TYPES, renderBlockFields, onSelectBlock })
  const editor = lexicalOf(host)
  await typeInEditor(editor, "/hero")
  await act(async () => { editor.dispatchCommand(KEY_ENTER_COMMAND, new window.KeyboardEvent("keydown")) })
  await settle()
  assert.equal(popover(), null)
  assert.equal(calls.at(-1)?.block.type, "hero", "the host was told of the new block")
  await unmount()
})

test("renderBlock alone opens no popover either, even with a fields form", async () => {
  const renderBlockFields = () => createElement("div", null, "fields")
  const { host, unmount } = await mount({ value: docOf(HERO), blockTypes: TYPES, renderBlock, renderBlockFields })
  await settle()
  await click(frame(host))
  assert.equal(popover(), null)
  await unmount()
})

test("an unreadable node is not drawn by renderBlock and is not reported", async () => {
  const { calls, onSelectBlock } = recorder()
  const broken = { type: "supatype-block", version: 1, block: { type: "hero", data: "no" } }
  const { host, unmount } = await mount({ value: docOf(broken), blockTypes: TYPES, renderBlock, onSelectBlock })
  await settle()
  assert.equal(host.querySelector("input"), null)
  await selectNode(lexicalOf(host), 0)
  assert.deepEqual(calls, [])
  await unmount()
})

test("undo, redo and select all pressed in a body field are the field's, not the document's", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: docOf(para("before"), HERO), blockTypes: TYPES, renderBlock, onChange: (json) => saved.push(json) })
  const editor = lexicalOf(host)
  await settle()
  await type(input(host), "Hello there")
  const written = JSON.stringify(blocks(saved))
  for (const [key, keyCode] of [["z", 90], ["y", 89], ["a", 65]]) {
    await act(async () => { input(host).dispatchEvent(new window.KeyboardEvent("keydown", { key, keyCode, ctrlKey: true, bubbles: true, cancelable: true })) })
  }
  await settle()
  const kept = editor.getEditorState().toJSON().root.children.filter((node) => node.type === "supatype-block")
  assert.equal(JSON.stringify(kept), written, "the typed entry stays")
  assert.equal(saved.length, 1, "no further edit was made")
  await unmount()
})
