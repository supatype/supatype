// The editor inside someone else's page: chrome drawn in a shadow root, the text mounted on an element
// the page already has, a host that draws the insert picker, and the hover chrome of the page variant.
import { test } from "node:test"
import assert from "node:assert/strict"
import { act, editorPackage, lexicalOf, mount, settle, typeInEditor } from "./dom.mjs"

const { $getRoot } = await import("lexical")

const textNode = (text) => ({ type: "text", version: 1, text, format: 0, style: "", mode: "normal", detail: 0 })
const block = { version: 1, format: "", indent: 0, direction: null, textFormat: 0, textStyle: "" }
const para = (text) => ({ type: "paragraph", ...block, children: [textNode(text)] })
const doc = (...children) => ({ root: { type: "root", version: 1, format: "", indent: 0, direction: null, children } })

/** A shadow root on a host in the page, as a customer's page would give the editor. */
function shadow() {
  const host = document.createElement("div")
  document.body.append(host)
  return { host, root: host.attachShadow({ mode: "open" }) }
}

async function caretAt(editor, index) {
  await act(async () => {
    const root = editor.getRootElement()
    root.tabIndex = 0
    root.focus()
    editor.update(() => { $getRoot().getChildAtIndex(index).selectStart() })
  })
  await settle()
}

test("the block bar is drawn inside the given shadow root, not the page body", async () => {
  const { host: shadowHost, root } = shadow()
  const { host, unmount } = await mount({ value: doc(para("one")), portalRoot: root })
  await caretAt(lexicalOf(host), 0)
  assert.ok(root.querySelector("[role=toolbar][aria-label='Block']"), "the bar is in the shadow root")
  assert.equal(document.querySelector("[role=toolbar][aria-label='Block']"), null, "and not found from the document")
  await unmount()
  shadowHost.remove()
})

test("a press inside a menu in a shadow root is inside, and one outside closes it", async () => {
  const { host: shadowHost, root } = shadow()
  const { host, unmount } = await mount({ value: doc(para("one"), para("two")), portalRoot: root })
  await caretAt(lexicalOf(host), 0)
  await act(async () => { root.querySelector("[aria-label='More block actions']").click() })
  await settle()
  const menu = () => root.querySelector("[role=menu][aria-label='Block actions']")
  assert.ok(menu(), "the menu opened in the shadow root")
  await act(async () => { menu().dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true, composed: true })) })
  await settle()
  assert.ok(menu(), "a press inside it, seen from the document as a press on the shadow host, keeps it open")
  await act(async () => { document.body.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true })) })
  await settle()
  assert.equal(menu(), null, "a press outside closes it")
  await unmount()
  shadowHost.remove()
})

test("the editor mounts on an element the page has, and the chrome stays in the portal root", async () => {
  const page = document.createElement("p")
  page.textContent = "stale"
  document.body.append(page)
  let editor = null
  const { host, unmount } = await mount({ value: doc(para("from the page")), rootElement: page, onEditor: (made) => { editor = made }, variant: "page" })
  await settle()
  assert.ok(editor, "onEditor got the Lexical editor")
  assert.equal(editor.getRootElement(), page)
  assert.equal(editor.isEditable(), true)
  assert.equal(page.textContent, "from the page")
  assert.equal(host.querySelector("[contenteditable]"), null, "the editor rendered no editing area of its own")
  await typeInEditor(editor, "typed")
  assert.match(page.textContent, /typed/)
  await unmount()
  assert.equal(editor.getRootElement(), null, "the page element is let go on unmount")
  page.remove()
})

test("the page variant draws no frame, surface or appender", async () => {
  const { host, unmount } = await mount({ value: doc(para("one")), variant: "page" })
  await settle()
  assert.equal(host.querySelector(".su-richtext"), null)
  assert.equal(host.querySelector("[aria-label='Add block at the end']"), null, "no appender")
  assert.equal(host.querySelector("[role=toolbar]"), null, "no fixed toolbar row")
  await unmount()
  const boxed = await mount({ value: doc(para("one")) })
  await settle()
  assert.ok(boxed.host.querySelector("[aria-label='Add block at the end']"), "the boxed variant still has its appender")
  await boxed.unmount()
})

test("with onInsertRequest the empty-line plus tells the host instead of opening the menu", async () => {
  const asked = []
  const { host, unmount } = await mount({ value: doc(para("one"), para("")), onInsertRequest: (index, at) => asked.push({ index, at }) })
  await caretAt(lexicalOf(host), 1)
  await act(async () => { document.querySelector("[aria-label='Add block']").click() })
  await settle()
  assert.equal(asked.length, 1)
  assert.equal(asked[0].index, 1)
  assert.equal(typeof asked[0].at.x, "number")
  assert.equal(document.querySelector("[role=menu][aria-label='Insert']"), null, "the editor opened no menu of its own")
  await unmount()
})

test("with onInsertRequest the slash menu's Embed entry tells the host", async () => {
  const asked = []
  const { host, unmount } = await mount({ value: doc(para("one")), onInsertRequest: (index) => asked.push(index) })
  const editor = lexicalOf(host)
  await typeInEditor(editor, "/embed")
  const entry = [...document.querySelectorAll("[role=listbox] [role=option]")].find((o) => /Embed/.test(o.textContent))
  await act(async () => { entry.click() })
  await settle()
  assert.deepEqual(asked, [0])
  assert.equal(editor.getEditorState().read(() => $getRoot().getTextContent()), "", "the typed /embed is gone")
  await unmount()
})

test("without onInsertRequest the editor's own menu opens as before", async () => {
  const { host, unmount } = await mount({ value: doc(para("one"), para("")) })
  await caretAt(lexicalOf(host), 1)
  await act(async () => { document.querySelector("[aria-label='Add block']").click() })
  await settle()
  assert.ok(document.querySelector("[role=menu][aria-label='Insert']"))
  await unmount()
})

test("hover chrome: nothing at rest, an outline, grip and plus on hover, all in the shadow root", async () => {
  const asked = []
  const { host: shadowHost, root } = shadow()
  const { host, unmount } = await mount({ value: doc(para("one"), para("two")), variant: "page", portalRoot: root, onInsertRequest: (index) => asked.push(index) })
  await settle()
  const editor = lexicalOf(host)
  assert.equal(root.querySelector("[data-su-hover-outline]"), null, "no outline at rest")
  assert.equal(root.querySelector("[data-su-hover-gutter]"), null, "no gutter at rest")
  const second = editor.getRootElement().children[1]
  await act(async () => { second.dispatchEvent(new window.MouseEvent("mousemove", { bubbles: true })) })
  await settle()
  assert.ok(root.querySelector("[data-su-hover-outline]"), "the outline shows")
  assert.ok(root.querySelector("[data-su-hover-gutter] [aria-label='Drag to move block']"), "the grip shows")
  assert.equal(document.querySelector("[data-su-hover-gutter]"), null, "nothing leaked to the page body")
  await act(async () => { root.querySelector("[aria-label='Add block after']").click() })
  await settle()
  assert.deepEqual(asked, [2], "the plus asks for a block after the hovered one")
  await act(async () => { editor.getRootElement().dispatchEvent(new window.MouseEvent("mouseleave", { relatedTarget: document.body })) })
  await settle()
  assert.equal(root.querySelector("[data-su-hover-outline]"), null, "leaving takes the chrome away")
  await unmount()
  shadowHost.remove()
})

test("hover chrome: the gutter ends at the block's left edge with a scrollbar on the window", async () => {
  // A classic scrollbar makes the window wider than the page: right: was measured from the window
  // and left a gap the pointer fell into on its way to the plus, which took the gutter away.
  Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: window.innerWidth - 17 })
  const { host: shadowHost, root } = shadow()
  const { host, unmount } = await mount({ value: doc(para("one"), para("two")), variant: "page", portalRoot: root })
  await settle()
  const second = lexicalOf(host).getRootElement().children[1]
  second.getBoundingClientRect = () => ({ left: 300, right: 900, top: 100, bottom: 130, width: 600, height: 30, x: 300, y: 100 })
  await act(async () => { second.dispatchEvent(new window.MouseEvent("mousemove", { bubbles: true })) })
  await settle()
  const { style } = root.querySelector("[data-su-hover-gutter]")
  const end = style.right === "" ? Number.parseFloat(style.left) : document.documentElement.clientWidth - Number.parseFloat(style.right)
  assert.equal(end, 300, "no gap between the gutter and the block")
  if (style.right === "") assert.equal(style.transform, "translateX(-100%)", "the gutter hangs to the left of its anchor")
  await unmount()
  shadowHost.remove()
  delete document.documentElement.clientWidth
})

test("the package exports the portal root and the hover plugin", () => {
  for (const name of ["PortalRootProvider", "usePortalRoot", "HoverBlockPlugin"]) assert.equal(typeof editorPackage[name], "function", name)
})

test("the page's element can be typed into, follows editable, and is given back as it was", async () => {
  const page = document.createElement("div")
  document.body.append(page)
  let editor = null
  const { unmount } = await mount({ value: doc(para("one")), rootElement: page, variant: "page", onEditor: (made) => { editor = made } })
  await settle()
  assert.equal(page.getAttribute("contenteditable"), "true", "the browser will take typing")
  assert.equal(page.getAttribute("role"), "textbox")
  assert.equal(page.getAttribute("aria-multiline"), "true")
  await act(async () => { editor.setEditable(false) })
  assert.equal(page.getAttribute("contenteditable"), "false")
  await unmount()
  assert.equal(page.hasAttribute("contenteditable"), false)
  assert.equal(page.hasAttribute("role"), false)
  assert.equal(page.hasAttribute("aria-multiline"), false)
  page.remove()
})
