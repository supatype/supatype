// Blocks in the editor: one slash entry per block kind, inserting one, editing its fields in a
// popover through the host's form, and the block menu's duplicate and delete on a block node.
import { test } from "node:test"
import assert from "node:assert/strict"
import { createElement } from "react"
import { act, editorPackage, lexicalOf, mount, settle, typeInEditor } from "./dom.mjs"

const { $createNodeSelection, $getRoot, $setSelection, KEY_ENTER_COMMAND } = await import("lexical")

const docOf = (...children) => ({ root: { type: "root", version: 1, format: "", indent: 0, direction: null, children } })
const blockNode = (type, data) => ({ type: "supatype-block", version: 1, block: { type, data } })
const TYPES = [
  { name: "hero", label: "Hero banner", icon: "★", preview: { title: "heading" } },
  { name: "cta", label: "Call to action" },
]

const options = () => [...document.querySelectorAll("[role=listbox] [role=option]")].map((o) => o.textContent)
const groups = () => [...document.querySelectorAll("[role=listbox] .su-richtext-menu-group")].map((g) => g.textContent)
const popover = () => document.querySelector("[role=dialog][aria-label$=' fields']")
const savedBlocks = (saved) => saved.at(-1)?.root.children.filter((node) => node.type === "supatype-block") ?? []

/** A fields form with one button, standing in for Studio's widgets: it writes `heading` and an extra key. */
const renderBlockFields = (block, onChange) =>
  createElement("button", {
    id: "fill",
    onClick: () => onChange({ ...block, data: { ...block.data, heading: "Typed", extra: { kept: true } } }),
  }, `fields of ${block.type}`)

async function pickSlash(editor, query) {
  await typeInEditor(editor, query)
  await act(async () => { editor.dispatchCommand(KEY_ENTER_COMMAND, new window.KeyboardEvent("keydown")) })
  await settle()
}

async function click(element) {
  await act(async () => { element.click() })
  await settle()
}

test("the slash menu lists one entry per block kind under a Blocks heading", async () => {
  const { host, unmount } = await mount({ blockTypes: TYPES })
  await typeInEditor(lexicalOf(host), "/")
  assert.deepEqual(options().slice(-2), ["★Hero banner", "▤Call to action"])
  assert.deepEqual(groups(), ["Blocks"])
  await typeInEditor(lexicalOf(host), "/hero")
  assert.deepEqual(options(), ["★Hero banner"])
  await unmount()
})

test("no blockTypes means no Blocks group", async () => {
  const { host, unmount } = await mount({})
  await typeInEditor(lexicalOf(host), "/")
  assert.deepEqual(groups(), [])
  assert.equal(options().some((o) => o.includes("Hero")), false)
  await unmount()
})

test("picking a block kind inserts the node with empty data and opens its popover", async () => {
  const saved = []
  const { host, unmount } = await mount({ blockTypes: TYPES, renderBlockFields, onChange: (json) => saved.push(json) })
  await pickSlash(lexicalOf(host), "/hero")
  assert.deepEqual(savedBlocks(saved), [blockNode("hero", {})])
  assert.deepEqual(saved.at(-1).root.children.map((n) => n.type), ["supatype-block", "paragraph"])
  assert.match(popover()?.textContent ?? "", /fields of hero/)
  await unmount()
})

test("without renderBlockFields an inserted block opens no popover and a click opens none", async () => {
  const { host, unmount } = await mount({ blockTypes: TYPES })
  await pickSlash(lexicalOf(host), "/hero")
  assert.equal(popover(), null)
  await click(host.querySelector("[aria-label='Hero banner block']"))
  assert.equal(popover(), null)
  assert.equal(host.querySelector("[aria-label='Hero banner block']").getAttribute("role"), "group", "a card with no form is not a button")
  await unmount()
})

test("clicking a card opens its popover, and the form's onChange writes the block back", async () => {
  const saved = []
  const value = docOf(blockNode("hero", { futureKey: 1 }))
  const { host, unmount } = await mount({ value, blockTypes: TYPES, renderBlockFields, onChange: (json) => saved.push(json) })
  await settle()
  assert.equal(popover(), null)
  await click(host.querySelector("[aria-label='Hero banner block']"))
  assert.ok(popover(), "the card opens its popover")
  await click(document.querySelector("#fill"))
  assert.deepEqual(savedBlocks(saved), [blockNode("hero", { futureKey: 1, heading: "Typed", extra: { kept: true } })])
  assert.match(host.querySelector("[aria-label='Hero banner block']").textContent, /Typed/, "the card shows the new title")
  await unmount()
})

test("Escape closes the popover", async () => {
  const value = docOf(blockNode("hero", {}))
  const { host, unmount } = await mount({ value, blockTypes: TYPES, renderBlockFields })
  await settle()
  await click(host.querySelector("[aria-label='Hero banner block']"))
  await act(async () => { popover().dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })) })
  assert.equal(popover(), null)
  await unmount()
})

test("Enter on the selected card opens its popover", async () => {
  const value = docOf(blockNode("hero", {}))
  const { host, unmount } = await mount({ value, blockTypes: TYPES, renderBlockFields })
  const editor = lexicalOf(host)
  await settle()
  await act(async () => {
    editor.focus()
    editor.update(() => {
      const selection = $createNodeSelection()
      selection.add($getRoot().getFirstChild().getKey())
      $setSelection(selection)
    })
  })
  await settle()
  await act(async () => { editor.dispatchCommand(KEY_ENTER_COMMAND, new window.KeyboardEvent("keydown")) })
  await settle()
  assert.ok(popover())
  await unmount()
})

test("a read-only editor opens no popover", async () => {
  const value = docOf(blockNode("hero", {}))
  const { host, unmount } = await mount({ value, blockTypes: TYPES, renderBlockFields, editable: false })
  await settle()
  await click(host.querySelector("[aria-label='Hero banner block']"))
  assert.equal(popover(), null)
  await unmount()
})

const menu = () => document.querySelector("[role=menu][aria-label='Block actions']")
const entries = () => [...(menu()?.querySelectorAll("[role=menuitem]") ?? [])].map((item) => item.textContent)

/** Selects the first block on its own and opens its menu from the toolbar. */
async function openMenu(host) {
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
  await act(async () => { host.querySelector("[role=toolbar] button[aria-label='Block actions']").click() })
  await settle()
}

async function pickItem(label) {
  const item = [...menu().querySelectorAll("[role=menuitem]")].find((el) => el.textContent === label)
  await act(async () => { item.click() })
  await settle()
}

test("a block node's menu has move, duplicate and delete, and no turn into", async () => {
  const value = docOf(blockNode("hero", {}), { type: "paragraph", version: 1, format: "", indent: 0, direction: null, textFormat: 0, textStyle: "", children: [] })
  const { host, unmount } = await mount({ value, blockTypes: TYPES })
  await openMenu(host)
  assert.deepEqual(entries(), ["Move down", "Duplicate", "Delete"])
  await unmount()
})

test("duplicating a block node copies its data", async () => {
  const saved = []
  const data = { heading: "Hi", futureKey: [1, 2] }
  const { host, unmount } = await mount({ value: docOf(blockNode("hero", data)), blockTypes: TYPES, onChange: (json) => saved.push(json) })
  await openMenu(host)
  await pickItem("Duplicate")
  assert.deepEqual(savedBlocks(saved), [blockNode("hero", data), blockNode("hero", data)])
  await unmount()
})

test("deleting a block node removes it and leaves an empty line", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: docOf(blockNode("hero", { heading: "Hi" })), blockTypes: TYPES, onChange: (json) => saved.push(json) })
  await openMenu(host)
  await pickItem("Delete")
  assert.deepEqual(savedBlocks(saved), [])
  assert.deepEqual(saved.at(-1).root.children.map((n) => n.type), ["paragraph"])
  await unmount()
})

const NAMED = { name: "cta", label: "Call to action", icon: "megaphone" }
const named = (name) => createElement("i", { "data-icon": name })
const withParts = (BlockIcon) => ({ ...editorPackage.defaultEditorParts, BlockIcon })

test("the default BlockIcon draws a long icon name as the default mark, and a short glyph as itself", async () => {
  const value = docOf(blockNode("cta", {}), blockNode("hero", {}))
  const { host, unmount } = await mount({ value, blockTypes: [NAMED, TYPES[0]] })
  await settle()
  assert.match(host.querySelector("[aria-label='Call to action block']")?.textContent ?? "", /▤/)
  assert.match(host.querySelector("[aria-label='Hero banner block']")?.textContent ?? "", /★/)
  await unmount()
})

test("a BlockIcon part draws the card's icon and the slash entry's, by name", async () => {
  const value = docOf(blockNode("cta", {}))
  const { host, unmount } = await mount({ value, blockTypes: [NAMED], parts: withParts(({ name }) => named(name)) })
  await settle()
  assert.equal(host.querySelector("[aria-label='Call to action block'] [data-icon]")?.getAttribute("data-icon"), "megaphone")
  await typeInEditor(lexicalOf(host), "/")
  assert.equal(document.querySelector("[role=listbox] [role=option] [data-icon]")?.getAttribute("data-icon"), "megaphone")
  await unmount()
})

test("a kind with no icon does not call the BlockIcon part", async () => {
  const value = docOf(blockNode("cta", {}))
  const { host, unmount } = await mount({ value, blockTypes: [TYPES[1]], parts: withParts(({ name }) => named(name)) })
  await settle()
  assert.equal(host.querySelector("[data-icon]"), null)
  await unmount()
})

test("typing in the popover's form leaves the page's caret alone, so keys never land in the document", async () => {
  const paragraph = { type: "paragraph", version: 1, format: "", indent: 0, direction: null, textFormat: 0, textStyle: "", children: [{ type: "text", version: 1, text: "Before", format: 0, style: "", mode: "normal", detail: 0 }] }
  const value = docOf(paragraph, blockNode("hero", {}))
  const { host, unmount } = await mount({ value, blockTypes: TYPES, renderBlockFields })
  const editor = lexicalOf(host)
  await settle()
  await click(host.querySelector("[aria-label='Hero banner block']"))
  // The caret Lexical still holds sits in the paragraph, and focus has moved into the form, which
  // takes the page's selection with it.
  await act(async () => {
    editor.update(() => { $getRoot().getFirstChild().selectEnd() })
  })
  await settle()
  window.getSelection().removeAllRanges()
  await click(document.querySelector("#fill"))
  const selection = window.getSelection()
  const inDocument = selection.rangeCount > 0 && host.contains(selection.anchorNode)
  assert.equal(inDocument, false, "the form's change did not move the page's caret back into the document")
  await unmount()
})
