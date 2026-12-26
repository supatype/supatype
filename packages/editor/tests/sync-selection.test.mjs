// A key can reach the editor before the browser has said the caret moved. Lexical must read the caret first.
import { test } from "node:test"
import assert from "node:assert/strict"
import { act, lexicalOf, mount, settle } from "./dom.mjs"

const { $getRoot, $getSelection, COMMAND_PRIORITY_LOW, KEY_ARROW_RIGHT_COMMAND } = await import("lexical")

const textNode = (text) => ({ type: "text", version: 1, text, format: 0, style: "", mode: "normal", detail: 0 })
const block = { version: 1, format: "", indent: 0, direction: null, textFormat: 0, textStyle: "" }
const para = (text) => ({ type: "paragraph", ...block, children: [textNode(text)] })
const value = { root: { type: "root", version: 1, format: "", indent: 0, direction: null, children: [para("first"), para("second")] } }

const offsetOf = (editor) => editor.getEditorState().read(() => $getSelection()?.anchor.offset)

test("a key pressed before selectionchange is handled against the caret the page shows", async () => {
  const { host, unmount } = await mount({ value })
  const editor = lexicalOf(host)
  await act(async () => {
    const root = editor.getRootElement()
    root.tabIndex = 0
    root.focus()
    editor.update(() => { $getRoot().getFirstChild().selectEnd() })
  })
  await settle()
  assert.equal(offsetOf(editor), 5)
  // A browser says so when Lexical writes the caret; jsdom does not, and Lexical waits for it.
  await act(async () => { document.dispatchEvent(new window.Event("selectionchange")) })

  // What a key handler sees: the browser has moved the caret, and the key arrives before the event that says so.
  let seen
  const stop = editor.registerCommand(KEY_ARROW_RIGHT_COMMAND, () => { seen = $getSelection()?.anchor.offset; return false }, COMMAND_PRIORITY_LOW)
  const text = editor.getRootElement().querySelector("p").firstChild.firstChild
  await act(async () => {
    window.getSelection().setBaseAndExtent(text, 2, text, 2)
    editor.getRootElement().dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", keyCode: 39, bubbles: true, cancelable: true }))
  })
  assert.equal(seen, 2)
  stop()
  await unmount()
})
