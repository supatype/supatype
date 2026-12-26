// The slash menu, driven the way a keyboard drives it: type "/" and a query, move with the arrow
// keys, pick with Enter, and the typed "/query" turns into the block.
import { test } from "node:test"
import assert from "node:assert/strict"
import { act, lexicalOf, mount, settle, typeInEditor } from "./dom.mjs"

const { $getRoot, KEY_ARROW_DOWN_COMMAND, KEY_ENTER_COMMAND, KEY_ESCAPE_COMMAND } = await import("lexical")

const menuEntries = () => [...document.querySelectorAll("[role=listbox] [role=option]")].map((o) => o.textContent)
const highlighted = () => document.querySelector("[role=listbox] [aria-selected=true]")?.textContent ?? null

async function press(editor, command) {
  await act(async () => { editor.dispatchCommand(command, new window.KeyboardEvent("keydown")) })
  await settle()
}

test("\"/\" opens the menu of blocks and typing filters it", async () => {
  const { host, unmount } = await mount({})
  const editor = lexicalOf(host)
  await typeInEditor(editor, "/")
  assert.deepEqual(menuEntries(), ["H1Heading 1", "H2Heading 2", "H3Heading 3", "•Bullet list", "1.Numbered list", "❝Quote", "</>Code block", "▦Table", "▶Embed", "─Divider"])
  await typeInEditor(editor, "/num")
  assert.deepEqual(menuEntries(), ["1.Numbered list"])
  await unmount()
})

test("the arrow keys move through the menu and Enter turns the line into the block", async () => {
  const { host, unmount } = await mount({})
  const editor = lexicalOf(host)
  await typeInEditor(editor, "/head")
  assert.equal(highlighted(), "H1Heading 1")
  await press(editor, KEY_ARROW_DOWN_COMMAND)
  assert.equal(highlighted(), "H2Heading 2")
  await press(editor, KEY_ENTER_COMMAND)
  const block = editor.getEditorState().read(() => {
    const first = $getRoot().getFirstChild()
    return { type: first.getType(), tag: first.getTag?.() }
  })
  assert.deepEqual(block, { type: "heading", tag: "h2" })
  assert.equal(editor.getEditorState().read(() => $getRoot().getTextContent()), "")
  assert.deepEqual(menuEntries(), [])
  await unmount()
})

test("Escape closes the menu and leaves the typed text", async () => {
  const { host, unmount } = await mount({})
  const editor = lexicalOf(host)
  await typeInEditor(editor, "/quo")
  assert.deepEqual(menuEntries(), ["❝Quote"])
  await press(editor, KEY_ESCAPE_COMMAND)
  assert.deepEqual(menuEntries(), [])
  assert.equal(editor.getEditorState().read(() => $getRoot().getTextContent()), "/quo")
  await unmount()
})

test("a slash in the middle of a word opens nothing", async () => {
  const { host, unmount } = await mount({})
  const editor = lexicalOf(host)
  await typeInEditor(editor, "and/or")
  assert.deepEqual(menuEntries(), [])
  await unmount()
})

test("a read-only editor has no slash menu", async () => {
  const { host, unmount } = await mount({ editable: false })
  const editor = lexicalOf(host)
  await typeInEditor(editor, "/")
  assert.deepEqual(menuEntries(), [])
  await unmount()
})
