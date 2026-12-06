// Mounts the parts a data table draws around its rows (Toolbar, Pager, EmptyState, Alert) in jsdom
// and checks the element, the role and the behaviour each one carries.
import { test } from "node:test"
import assert from "node:assert/strict"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { JSDOM } from "jsdom"

const dom = new JSDOM("<!doctype html><html><body></body></html>")
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Event", "MouseEvent"]) {
  Object.defineProperty(globalThis, key, { value: key === "window" ? dom.window : dom.window[key], configurable: true })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const { act, createElement: h } = await import("react")
const { createRoot } = await import("react-dom/client")
const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const ui = await import(pathToFileURL(join(pkgDir, "dist/index.js")).href)

async function mount(element) {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(element))
  return host
}

test("the table surround parts are exported", () => {
  for (const name of ["Toolbar", "Pager", "EmptyState", "Alert"]) {
    assert.notEqual(ui[name], undefined, `${name} is not exported from @supatype/ui`)
  }
})

test("Toolbar lays its children in a row and keeps the caller's class", async () => {
  const host = await mount(h(ui.Toolbar, { className: "mine" }, h("span", null, "a"), h("span", null, "b")))
  const bar = host.firstElementChild
  assert.ok(bar.className.includes("flex"))
  assert.ok(bar.className.includes("mine"))
  assert.equal(bar.children.length, 2)
})

test("EmptyState is a status region that says its words", async () => {
  const host = await mount(h(ui.EmptyState, null, "Nothing here yet"))
  const region = host.querySelector("[role=status]")
  assert.equal(region?.textContent, "Nothing here yet")
})

test("Alert is announced as an alert", async () => {
  const host = await mount(h(ui.Alert, null, "permission denied"))
  assert.equal(host.querySelector("[role=alert]")?.textContent, "permission denied")
})

test("Pager shows its label and two buttons that call their handlers", async () => {
  const calls = []
  const host = await mount(
    h(ui.Pager, {
      label: "1 to 10 of 25",
      previous: { label: "Previous", disabled: true, onClick: () => calls.push("previous") },
      next: { label: "Next", disabled: false, onClick: () => calls.push("next") },
    }),
  )
  assert.ok(host.textContent.includes("1 to 10 of 25"))
  const [previous, next] = Array.from(host.querySelectorAll("button"))
  assert.equal(previous.textContent, "Previous")
  assert.equal(previous.disabled, true)
  assert.equal(next.disabled, false)
  await act(async () => next.click())
  assert.deepEqual(calls, ["next"])
})

test("CellValue is exported and says its words with a tone and an optional title", async () => {
  assert.notEqual(ui.CellValue, undefined, "CellValue is not exported from @supatype/ui")
  const host = await mount(h(ui.CellValue, { tone: "muted", title: "the whole value" }, "-"))
  const cell = host.firstElementChild
  assert.equal(cell.tagName, "SPAN")
  assert.equal(cell.textContent, "-")
  assert.equal(cell.getAttribute("title"), "the whole value")
  const plain = await mount(h(ui.CellValue, null, "x"))
  const accent = await mount(h(ui.CellValue, { tone: "accent" }, "x"))
  assert.notEqual(plain.firstElementChild.className, host.firstElementChild.className)
  assert.notEqual(accent.firstElementChild.className, plain.firstElementChild.className)
})
