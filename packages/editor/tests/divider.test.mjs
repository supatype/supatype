// The divider: picked from the slash menu, typed as "---" plus a space, and saved as Lexical's own
// `horizontalrule` node, which the renderers print as <hr />.
import { test } from "node:test"
import assert from "node:assert/strict"
import { act, lexicalOf, mount, settle, typeInEditor } from "./dom.mjs"

const { $getRoot, $getSelection, KEY_ENTER_COMMAND } = await import("lexical")

const blockTypes = (editor) => editor.getEditorState().read(() => $getRoot().getChildren().map((node) => node.getType()))

test("picking Divider from the slash menu puts a divider where the typed /query was", async () => {
  const saved = []
  const { host, unmount } = await mount({ onChange: (json) => saved.push(json) })
  const editor = lexicalOf(host)
  await typeInEditor(editor, "/divi")
  await act(async () => { editor.dispatchCommand(KEY_ENTER_COMMAND, new window.KeyboardEvent("keydown")) })
  await settle()
  assert.ok(blockTypes(editor).includes("horizontalrule"))
  assert.equal(editor.getEditorState().read(() => $getRoot().getTextContent()).includes("/divi"), false)
  assert.ok(saved.at(-1).root.children.some((node) => node.type === "horizontalrule"))
  await unmount()
})

test("typing --- and a space turns the line into a divider", async () => {
  const { host, unmount } = await mount({})
  const editor = lexicalOf(host)
  await typeInEditor(editor, "---")
  await act(async () => { editor.update(() => $getSelection().insertText(" ")) })
  await settle()
  assert.equal(blockTypes(editor)[0], "horizontalrule")
  await unmount()
})

test("a read-only editor does not turn --- into a divider", async () => {
  const { host, unmount } = await mount({ editable: false })
  const editor = lexicalOf(host)
  await typeInEditor(editor, "---")
  await act(async () => { editor.update(() => $getSelection()?.insertText(" ")) })
  await settle()
  assert.deepEqual(blockTypes(editor), ["paragraph"])
  await unmount()
})
