// The table: picked from the slash menu as three rows of three with a header row, then grown and
// shrunk with the table tools the toolbar shows while the caret is in it.
import { test } from "node:test"
import assert from "node:assert/strict"
import { act, lexicalOf, mount, settle, typeInEditor } from "./dom.mjs"

const { $getRoot, KEY_ENTER_COMMAND } = await import("lexical")
const { $isTableNode } = await import("@lexical/table")

/** The first table's rows, each a list of its cells' header states. */
const tableShape = (editor) =>
  editor.getEditorState().read(() => {
    const table = $getRoot().getChildren().find($isTableNode)
    return table === undefined ? null : table.getChildren().map((row) => row.getChildren().map((cell) => cell.getHeaderStyles()))
  })

async function insertTable(editor) {
  await typeInEditor(editor, "/table")
  await act(async () => { editor.dispatchCommand(KEY_ENTER_COMMAND, new window.KeyboardEvent("keydown")) })
  await settle()
}

const toolButton = (host, label) => host.querySelector(`button[title='${label}'], button[aria-label='${label}']`)

test("picking Table from the slash menu inserts three rows of three under a header row in place of the line", async () => {
  const saved = []
  const { host, unmount } = await mount({ onChange: (json) => saved.push(json) })
  const editor = lexicalOf(host)
  await insertTable(editor)
  assert.deepEqual(tableShape(editor), [[1, 1, 1], [0, 0, 0], [0, 0, 0]])
  assert.equal(saved.at(-1).root.children[0].type, "table", "the table takes the place of the empty line")
  assert.equal(host.querySelector("table th")?.tagName, "TH")
  await unmount()
})

test("the table tools show in a table and add and delete rows and columns", async () => {
  const { host, unmount } = await mount({})
  const editor = lexicalOf(host)
  assert.equal(toolButton(host, "Add row below"), null, "the table tools show only in a table")
  await insertTable(editor)

  const press = async (label) => {
    await act(async () => { toolButton(host, label).click() })
    await settle()
  }
  await press("Add row below")
  assert.equal(tableShape(editor).length, 4)
  await press("Add column right")
  assert.deepEqual(tableShape(editor).map((row) => row.length), [4, 4, 4, 4])
  await press("Delete row")
  assert.equal(tableShape(editor).length, 3)
  await press("Delete column")
  assert.deepEqual(tableShape(editor).map((row) => row.length), [3, 3, 3])
  await unmount()
})
