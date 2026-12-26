// A jsdom window for the tests that mount the built editor, and a way to mount it.
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { JSDOM } from "jsdom"

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true })
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "MutationObserver", "getComputedStyle", "KeyboardEvent", "InputEvent", "Event", "Text", "DocumentFragment", "AbortController", "AbortSignal", "ShadowRoot"]) {
  Object.defineProperty(globalThis, key, { value: key === "window" ? dom.window : dom.window[key], configurable: true })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const { act, createElement } = await import("react")
const { createRoot } = await import("react-dom/client")

export const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")

/**
 * Every Lexical module the built editor imports, loaded one at a time. Lexical's Node entry points
 * pick their dev or prod build with a top-level await, and Node 22 can leave a module graph with many
 * of those unsettled when it loads them all at once from one import, so the editor is loaded after.
 */
async function preloadLexical() {
  const specifiers = new Set()
  for (const file of readdirSync(join(pkgDir, "dist"), { recursive: true })) {
    if (!String(file).endsWith(".js")) continue
    const source = readFileSync(join(pkgDir, "dist", String(file)), "utf8")
    for (const [, specifier] of source.matchAll(/from "((?:@lexical\/[^"]+)|lexical)"/g)) specifiers.add(specifier)
  }
  for (const specifier of [...specifiers].sort()) await import(specifier)
}

await preloadLexical()

/** The built editor package. */
export const editorPackage = await import(pathToFileURL(join(pkgDir, "dist/index.js")).href)

/** Render the editor with `props`, returning a function that renders it again with new props. */
export async function mount(props) {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const render = (next) => act(async () => root.render(createElement(editorPackage.RichTextEditor, { onChange: () => {}, ...next })))
  await render(props)
  return { host, render, unmount: () => act(async () => { root.unmount(); host.remove() }) }
}

/** The Lexical editor behind a mounted editor. */
export function lexicalOf(host) {
  const editor = host.querySelector("[contenteditable]")?.__lexicalEditor
  if (editor === undefined) throw new Error("no Lexical editor mounted")
  return editor
}

/** Lets effects and Lexical's queued updates run. */
export async function settle() {
  for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
}

export { act }

// jsdom lays nothing out, so a range has no box. The typeahead menu asks for one to place itself.
const zeroRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON() { return this } })
dom.window.Range.prototype.getBoundingClientRect = zeroRect
dom.window.Range.prototype.getClientRects = () => []
dom.window.HTMLElement.prototype.scrollIntoView = () => {}

/**
 * Replace the first paragraph's text with `text` and put the caret at its end, as typing it would.
 * The editor is focused first, so Lexical mirrors the selection into the page.
 */
export async function typeInEditor(editor, text) {
  const lexical = await import("lexical")
  await act(async () => {
    editor.focus()
    editor.update(() => {
      const root = lexical.$getRoot()
      root.clear()
      const node = lexical.$createTextNode(text)
      root.append(lexical.$createParagraphNode().append(node))
      node.select(text.length, text.length)
    })
  })
  await settle()
}

/** jsdom has no ResizeObserver; the typeahead menu watches its anchor with one. */
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
