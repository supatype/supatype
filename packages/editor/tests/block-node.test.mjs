// The block node: a block of a Supatype Blocks kind inside a rich text document. It loads from and
// saves as exactly `{ type: "supatype-block", version: 1, block: { type, data } }`, keeps whatever
// data it was given, and shows as a labelled card whether or not the editor was told the kind.
import { test } from "node:test"
import assert from "node:assert/strict"
import { editorPackage, lexicalOf, mount, settle } from "./dom.mjs"

const docOf = (...children) => ({ root: { type: "root", version: 1, format: "", indent: 0, direction: null, children } })
const blockNode = (type, data) => ({ type: "supatype-block", version: 1, block: { type, data } })
const HERO_DATA = { heading: { en: "Welcome", de: "Willkommen" }, level: 2, nested: { keep: [1, "two", null] }, futureKey: true }
const HERO_TYPE = { name: "hero", label: "Hero banner", icon: "★", preview: { title: "heading", subtitle: "tagline" } }
const card = (host, name) => host.querySelector(`[aria-label='${name} block']`)

test("the block node is registered, so a document holding blocks is readable", () => {
  assert.ok(editorPackage.EDITOR_NODE_TYPES.has("supatype-block"))
  assert.ok(editorPackage.EDITOR_NODES.includes(editorPackage.SupatypeBlockNode))
})

test("a document with a block loads and saves byte for byte, unknown data keys included", async () => {
  const value = docOf(blockNode("hero", HERO_DATA))
  const changes = []
  const { host, unmount } = await mount({ value, blockTypes: [HERO_TYPE], onChange: (json) => changes.push(json) })
  await settle()
  const saved = lexicalOf(host).getEditorState().toJSON().root.children
  assert.deepEqual(saved, value.root.children)
  assert.equal(JSON.stringify(saved), JSON.stringify(value.root.children))
  assert.deepEqual(changes, [], "loading is not an edit")
  await unmount()
})

test("a block whose type is not in blockTypes is kept and shown as a card with its type name", async () => {
  const value = docOf(blockNode("pricing-table", { rows: 3 }))
  const { host, unmount } = await mount({ value, blockTypes: [HERO_TYPE] })
  await settle()
  assert.deepEqual(lexicalOf(host).getEditorState().toJSON().root.children, value.root.children)
  assert.match(card(host, "pricing-table")?.textContent ?? "", /pricing-table/)
  await unmount()
})

test("with no blockTypes at all a block still loads and shows its type name", async () => {
  const value = docOf(blockNode("hero", HERO_DATA))
  const { host, unmount } = await mount({ value })
  await settle()
  assert.deepEqual(lexicalOf(host).getEditorState().toJSON().root.children, value.root.children)
  assert.match(card(host, "hero")?.textContent ?? "", /hero/)
  await unmount()
})

test("the card shows the kind's label and icon and the preview title and subtitle, localised", async () => {
  const value = docOf(blockNode("hero", { heading: { en: "", de: "Willkommen" }, tagline: "Plain subtitle" }))
  const { host, unmount } = await mount({ value, blockTypes: [HERO_TYPE] })
  await settle()
  const text = card(host, "Hero banner")?.textContent ?? ""
  assert.match(text, /★/)
  assert.match(text, /Hero banner/)
  assert.match(text, /Willkommen/, "an empty en falls back to the first non-empty string")
  assert.match(text, /Plain subtitle/)
  await unmount()
})

test("the locale prop picks that language's preview text", async () => {
  const value = docOf(blockNode("hero", HERO_DATA))
  const { host, unmount } = await mount({ value, blockTypes: [HERO_TYPE], locale: "de" })
  await settle()
  assert.match(card(host, "Hero banner")?.textContent ?? "", /Willkommen/)
  await unmount()
})

test("a localised preview value shows the first language with text, not the last", async () => {
  const value = docOf(blockNode("hero", { heading: { en: "Erste", de: "Zweite" } }))
  const { host, unmount } = await mount({ value, blockTypes: [HERO_TYPE] })
  await settle()
  const text = card(host, "Hero banner")?.textContent ?? ""
  assert.match(text, /Erste/)
  assert.doesNotMatch(text, /Zweite/)
  await unmount()
})

test("a node that is not a readable block is saved back exactly as it was found and drawn as unreadable", async () => {
  const broken = [
    { type: "supatype-block", version: 1, block: { type: "", data: {} } },
    { type: "supatype-block", version: 1, block: { type: "hero", data: [1, 2] }, extra: "kept" },
    { type: "supatype-block", version: 1 },
  ]
  for (const node of broken) {
    const value = docOf(node)
    const { host, unmount } = await mount({ value, blockTypes: [HERO_TYPE] })
    await settle()
    assert.deepEqual(lexicalOf(host).getEditorState().toJSON().root.children, [node])
    assert.ok(card(host, "Unreadable"), "an unreadable card is drawn")
    await unmount()
  }
})

test("an unreadable block opens no fields form, so it is never rewritten from a guess", async () => {
  const value = docOf({ type: "supatype-block", version: 1, block: { type: "hero", data: "no" } })
  const { host, unmount } = await mount({ value, blockTypes: [HERO_TYPE], renderBlockFields: () => "form" })
  await settle()
  assert.equal(card(host, "Unreadable")?.getAttribute("role"), "group")
  await unmount()
})

test("a card falls back to the default language when the current one has no text", async () => {
  const value = docOf(blockNode("hero", { heading: { en: "Welcome", de: "", fr: "Bonjour" } }))
  const { host, unmount } = await mount({ value, blockTypes: [HERO_TYPE], locale: "de", defaultLocale: "en" })
  await settle()
  const text = card(host, "Hero banner")?.textContent ?? ""
  assert.match(text, /Welcome/)
  assert.doesNotMatch(text, /Bonjour/, "the default language, not the first with text")
  await unmount()
})
