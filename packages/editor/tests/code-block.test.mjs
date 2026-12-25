// The code block: picked from the slash menu, typed as three backticks, and saved as Lexical's
// `code` node with its language in the node's `language` field.
import { test } from "node:test"
import assert from "node:assert/strict"
import { act, lexicalOf, mount, settle, typeInEditor } from "./dom.mjs"

const { $getRoot, $getSelection, KEY_ENTER_COMMAND } = await import("lexical")

const firstBlock = (editor) =>
  editor.getEditorState().read(() => {
    const node = $getRoot().getFirstChild()
    return { type: node.getType(), language: node.getLanguage?.() ?? null }
  })

test("picking Code block from the slash menu turns the line into a code block", async () => {
  const saved = []
  const { host, unmount } = await mount({ onChange: (json) => saved.push(json) })
  const editor = lexicalOf(host)
  await typeInEditor(editor, "/code")
  await act(async () => { editor.dispatchCommand(KEY_ENTER_COMMAND, new window.KeyboardEvent("keydown")) })
  await settle()
  assert.equal(firstBlock(editor).type, "code")
  assert.equal(saved.at(-1).root.children[0].type, "code")
  await unmount()
})

test("typing three backticks, a language and a space starts a code block in that language", async () => {
  const { host, unmount } = await mount({})
  const editor = lexicalOf(host)
  await typeInEditor(editor, "```python")
  await act(async () => { editor.update(() => $getSelection().insertText(" ")) })
  await settle()
  assert.deepEqual(firstBlock(editor), { type: "code", language: "python" })
  await unmount()
})

test("the toolbar names the code block's language and the dialog changes it", async () => {
  const saved = []
  const { host, unmount } = await mount({ onChange: (json) => saved.push(json) })
  const editor = lexicalOf(host)
  const languageButton = () => host.querySelector("button[title='Code language'], button[aria-label='Code language']")
  assert.equal(languageButton(), null, "the language button shows only in a code block")

  await typeInEditor(editor, "```ts")
  await act(async () => { editor.update(() => $getSelection().insertText(" ")) })
  await settle()
  assert.equal(languageButton()?.textContent, "ts")

  await act(async () => { languageButton().click() })
  const input = document.querySelector("#su-richtext-code-language")
  assert.equal(input.value, "ts")
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set
  await act(async () => {
    setValue.call(input, "rust")
    input.dispatchEvent(new window.Event("input", { bubbles: true }))
  })
  const save = [...document.querySelectorAll("[role=dialog] button")].find((b) => b.textContent === "Save")
  await act(async () => { save.click() })
  await settle()
  assert.equal(firstBlock(editor).language, "rust")
  assert.equal(saved.at(-1).root.children[0].language, "rust")
  assert.equal(document.querySelector("[role=dialog]"), null)
  await unmount()
})
