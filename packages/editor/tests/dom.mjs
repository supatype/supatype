// A jsdom window for the tests that mount the built editor, and a way to mount it.
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { JSDOM } from "jsdom"

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true })
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "MutationObserver", "getComputedStyle", "KeyboardEvent", "InputEvent", "Event"]) {
  Object.defineProperty(globalThis, key, { value: key === "window" ? dom.window : dom.window[key], configurable: true })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const { act, createElement } = await import("react")
const { createRoot } = await import("react-dom/client")

export const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")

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
