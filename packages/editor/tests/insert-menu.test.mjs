// Adding things without the slash: the toolbar's Insert block button lists the block kinds and puts
// the one picked at the caret, and the inserters (the plus on an empty line and the appender) list everything the
// slash menu does and put the pick at the caret or on a new line after the last block.
import { test } from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { act, lexicalOf, mount, pkgDir, settle } from "./dom.mjs"

const { $getRoot } = await import("lexical")
const { OPEN_INSERT_MENU_COMMAND } = await import(pathToFileURL(join(pkgDir, "dist/dialog-commands.js")).href)

const textNode = (text) => ({ type: "text", version: 1, text, format: 0, style: "", mode: "normal", detail: 0 })
const block = { version: 1, format: "", indent: 0, direction: null, textFormat: 0, textStyle: "" }
const para = (text) => ({ type: "paragraph", ...block, children: text === "" ? [] : [textNode(text)] })
const doc = (...children) => ({ root: { type: "root", version: 1, format: "", indent: 0, direction: null, children } })
const TYPES = [{ name: "hero", label: "Hero banner" }, { name: "cta", label: "Call to action" }]

const menu = () => document.querySelector("[role=menu][aria-label='Insert']")
const entries = () => [...(menu()?.querySelectorAll("[role=menuitem]") ?? [])].map((item) => item.textContent)
const insertButton = (host) => host.querySelector("[role=toolbar] button[aria-label='Insert block']")
const kinds = (saved) => saved.at(-1).root.children.map((node) => node.type === "supatype-block" ? node.block.type : node.children.map((c) => c.text).join(""))

async function pick(label) {
  const item = [...menu().querySelectorAll("[role=menuitem]")].find((el) => el.textContent === label)
  await act(async () => { item.click() })
  await settle()
}

/** Asks for the insert menu beside block `index`, as an inserter does. */
async function plusAt(host, index) {
  const editor = lexicalOf(host)
  const key = editor.getEditorState().read(() => $getRoot().getChildAtIndex(index).getKey())
  await act(async () => { editor.dispatchCommand(OPEN_INSERT_MENU_COMMAND, { key, place: "after" }) })
  await settle()
}

test("the toolbar has an Insert block button only when the editor has block kinds", async () => {
  const without = await mount({ value: doc(para("one")) })
  assert.equal(insertButton(without.host), null)
  await without.unmount()
  const withKinds = await mount({ value: doc(para("one")), blockTypes: TYPES })
  assert.ok(insertButton(withKinds.host))
  await withKinds.unmount()
})

test("Insert block lists only the block kinds and puts the one picked at the caret", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: doc(para("one"), para("two")), blockTypes: TYPES, onChange: (json) => saved.push(json) })
  const editor = lexicalOf(host)
  await act(async () => {
    editor.focus()
    editor.update(() => { $getRoot().getChildAtIndex(0).selectEnd() })
  })
  await settle()
  await act(async () => { insertButton(host).click() })
  await settle()
  assert.deepEqual(entries(), ["Hero banner", "Call to action"])
  await pick("Call to action")
  assert.equal(menu(), null, "the menu closes on a pick")
  // The caret was at the end of a line, so the line it moves to after the block is a new empty one.
  assert.deepEqual(kinds(saved), ["one", "cta", "", "two"])
  await unmount()
})

test("Insert block before the editor is clicked into adds the block at the end", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: doc(para("one")), blockTypes: TYPES, onChange: (json) => saved.push(json) })
  await settle()
  await act(async () => { insertButton(host).click() })
  await settle()
  await pick("Hero banner")
  assert.deepEqual(kinds(saved).slice(0, 2), ["one", "hero"])
  await unmount()
})

test("plus lists what the slash menu lists and puts the pick on a new line below, leaving the text", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: doc(para("one"), para("two")), blockTypes: TYPES, onChange: (json) => saved.push(json) })
  await plusAt(host, 0)
  assert.ok(entries().includes("Heading 1"), "the text kinds are offered")
  assert.ok(entries().includes("Hero banner"), "and the block kinds")
  await pick("Hero banner")
  assert.deepEqual(kinds(saved), ["one", "hero", "two"])
  await unmount()
})

test("plus beside an empty line fills that line rather than adding another", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: doc(para("one"), para("")), blockTypes: TYPES, onChange: (json) => saved.push(json) })
  await plusAt(host, 1)
  await pick("Heading 1")
  const last = saved.at(-1).root.children
  assert.equal(last.length, 2, "no extra line was added")
  assert.equal(last[1].type, "heading")
  await unmount()
})

test("closing the plus menu without a pick changes nothing", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: doc(para("one")), blockTypes: TYPES, onChange: (json) => saved.push(json) })
  await plusAt(host, 0)
  const before = saved.length
  await act(async () => { menu().parentElement.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })) })
  await settle()
  assert.equal(menu(), null)
  assert.equal(saved.length, before, "nothing was written")
  await unmount()
})
