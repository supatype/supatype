// Renders each basic part the field inputs are built from, and checks the markup and behaviour
// an input depends on: roles, ARIA state, the element drawn, and the classes that carry its look.
import { test } from "node:test"
import assert from "node:assert/strict"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { JSDOM } from "jsdom"

const dom = new JSDOM("<!doctype html><html><body></body></html>")
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Event", "KeyboardEvent", "MouseEvent"]) {
  Object.defineProperty(globalThis, key, { value: key === "window" ? dom.window : dom.window[key], configurable: true })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const { act, createElement } = await import("react")
const { renderToString } = await import("react-dom/server")
const { createRoot } = await import("react-dom/client")
const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const ui = await import(pathToFileURL(join(pkgDir, "dist/index.js")).href)
const { tk } = await import(pathToFileURL(join(pkgDir, "dist/tokens.js")).href)

/** A part from the package entry, failing with its name when it is not exported. */
function part(name) {
  assert.ok(ui[name], `${name} is not exported from @supatype/ui`)
  return ui[name]
}

/** Server markup of `name` rendered with `props` and `children`. */
function html(name, props, ...children) {
  return renderToString(createElement(part(name), props, ...children))
}

/** Mount `element` in jsdom; returns the host node and an unmount function. */
async function mount(element) {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(element))
  return { host, unmount: () => act(async () => root.unmount()) }
}

test("IconButton: a button named and titled by its label, holding the glyph", () => {
  const out = html("IconButton", { label: "Close" }, "x")
  assert.match(out, /^<button[^>]*type="button"/)
  assert.match(out, /aria-label="Close"/)
  assert.match(out, /title="Close"/)
  assert.match(out, />x<\/button>$/)
})

test("ButtonLink: an anchor with the given href and a button's face", () => {
  const out = html("ButtonLink", { href: "/go", variant: "primary", size: "xs", className: "extra" }, "Go")
  assert.match(out, /^<a[^>]*href="\/go"/)
  assert.ok(out.includes(tk.bgPrimary), out)
  assert.match(out, /class="[^"]*text-\[0\.7rem\][^"]*"/)
  assert.match(out, /class="[^"]*extra[^"]*"/)
})

test("TextLink: an anchor with href, a type=button button without", () => {
  assert.match(html("TextLink", { href: "/docs" }, "Docs"), /^<a[^>]*href="\/docs"/)
  assert.match(html("TextLink", {}, "Act"), /^<button[^>]*type="button"/)
  assert.ok(html("TextLink", { tone: "muted" }, "Act").includes(tk.textSubtleForeground))
})

test("ListButton: full-width option button, aria-current only while selected", () => {
  assert.doesNotMatch(html("ListButton", {}, "A"), /aria-current/)
  const out = html("ListButton", { selected: true, className: "extra" }, "A")
  assert.match(out, /^<button[^>]*type="button"/)
  assert.match(out, /aria-current="true"/)
  assert.match(out, /class="[^"]*w-full[^"]*extra[^"]*"/)
})

test("DisclosureButton: carries aria-expanded; with nothing to disclose it is disabled and claims no state", () => {
  assert.match(html("DisclosureButton", { open: true }, "H"), /aria-expanded="true"/)
  assert.match(html("DisclosureButton", { open: false }, "H"), /aria-expanded="false"/)
  const none = html("DisclosureButton", { open: undefined }, "H")
  assert.match(none, /disabled/)
  assert.doesNotMatch(none, /aria-expanded/)
})

test("Switch: a role=switch button named by its label, and a click asks for the opposite value", async () => {
  const out = html("Switch", { checked: true, onChange: () => {}, label: "Active" })
  assert.match(out, /role="switch"/)
  assert.match(out, /aria-checked="true"/)
  assert.match(out, /aria-label="Active"/)
  const seen = []
  const { host, unmount } = await mount(createElement(part("Switch"), { checked: false, onChange: (v) => seen.push(v), label: "Active" }))
  await act(async () => host.querySelector("button").dispatchEvent(new window.MouseEvent("click", { bubbles: true })))
  assert.deepEqual(seen, [true])
  await unmount()
})

test("Popover: an absolutely placed panel under its anchor", () => {
  const out = html("Popover", { className: "extra" }, "Options")
  assert.match(out, /class="[^"]*absolute[^"]*top-full[^"]*extra[^"]*"/)
  assert.match(out, />Options<\/div>$/)
})

test("DropZone: a dashed outline that lights while a file is dragged over it", () => {
  assert.match(html("DropZone", {}, "Drop"), /border-dashed/)
  assert.ok(!html("DropZone", {}, "Drop").includes(tk.borderRing))
  assert.ok(html("DropZone", { active: true }, "Drop").includes(tk.borderRing))
})

test("Avatar: initials in a circle, hidden from screen readers, sized by `size`", () => {
  const out = html("Avatar", { initials: "AB", size: "lg" })
  assert.match(out, /aria-hidden="true"/)
  assert.match(out, /rounded-full/)
  assert.match(out, /h-9 w-9/)
  assert.match(out, />AB<\/span>$/)
})

test("CodeBlock: a monospace, horizontally scrolling block", () => {
  const out = html("CodeBlock", { className: "extra" }, "{}")
  assert.match(out, /class="[^"]*font-mono[^"]*extra[^"]*"/)
  assert.match(out, /overflow-x-auto/)
  assert.match(out, />\{\}<\/div>$/)
})

test("FileInput: a hidden file input that reports the chosen files, and none when dismissed", async () => {
  const out = html("FileInput", { onFiles: () => {}, accept: "image/*" })
  assert.match(out, /type="file"/)
  assert.match(out, /hidden/)
  assert.match(out, /accept="image\/\*"/)
  const heard = []
  const { host, unmount } = await mount(createElement(part("FileInput"), { onFiles: (files) => heard.push(files.length) }))
  await act(async () => host.querySelector("input").dispatchEvent(new window.Event("change", { bubbles: true })))
  assert.deepEqual(heard, [])
  await unmount()
})

test("FieldFrame: one boxed control made of parts, lit while any part has focus", () => {
  const out = html("FieldFrame", { className: "extra" }, "parts")
  assert.ok(out.includes(tk.focusWithinBorderRing) && out.includes("extra"), out)
  assert.match(out, />parts<\/div>$/)
})

test("Modal: a labelled aria-modal dialog that closes on Escape and on a click outside it", async () => {
  const out = html("Modal", { label: "Pick an image", onClose: () => {} }, "Body")
  assert.match(out, /role="dialog"/)
  assert.match(out, /aria-modal="true"/)
  assert.match(out, /aria-label="Pick an image"/)
  let closed = 0
  const { host, unmount } = await mount(createElement(part("Modal"), { label: "Pick", onClose: () => { closed += 1 } }, "Body"))
  await act(async () => { document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })) })
  assert.equal(closed, 1)
  await act(async () => host.firstElementChild.dispatchEvent(new window.MouseEvent("click", { bubbles: true })))
  assert.equal(closed, 2)
  await act(async () => host.querySelector("[role=dialog]").dispatchEvent(new window.MouseEvent("click", { bubbles: true })))
  assert.equal(closed, 2)
  await unmount()
})

test("Button gained the xs and icon sizes the field inputs use", () => {
  assert.match(html("Button", { size: "xs" }, "x"), /text-\[0\.7rem\]/)
  assert.match(html("Button", { size: "icon" }, "x"), /h-7 w-7/)
})

test("Button: an `icon` is drawn before the text, and is not a native attribute", () => {
  const out = html("Button", { icon: createElement("svg", { "data-glyph": "save" }) }, "Save")
  assert.match(out, /<button[^>]*><svg data-glyph="save"><\/svg>Save<\/button>/)
  assert.doesNotMatch(out, /icon=/)
  assert.match(html("Button", {}, "Save"), /<button[^>]*>Save<\/button>/)
})

test("Input, Select and Textarea: a prefix and a suffix are drawn beside the box, and only when given", () => {
  for (const name of ["Input", "Select", "Textarea"]) {
    const out = html(name, { prefix: "$", suffix: "hours" })
    assert.match(out, /<span[^>]*>\$<\/span>/, `${name} prefix`)
    assert.match(out, /<span[^>]*>hours<\/span>/, `${name} suffix`)
    assert.doesNotMatch(out, /prefix=|suffix=/, `${name} leaks the props to the element`)
    assert.doesNotMatch(html(name, {}), /<span/, `${name} draws no addon unasked`)
  }
})

test("Input, Select and Textarea: the prefix and suffix have ids the control is described by, after the caller's own", () => {
  for (const name of ["Input", "Select", "Textarea"]) {
    const out = html(name, { id: "f", prefix: "about", suffix: "hours", "aria-describedby": "f-help" })
    assert.match(out, /<span id="f-prefix"[^>]*>about<\/span>/, `${name} prefix id`)
    assert.match(out, /<span id="f-suffix"[^>]*>hours<\/span>/, `${name} suffix id`)
    assert.match(out, /aria-describedby="f-help f-prefix f-suffix"/, `${name} describedby`)
    assert.doesNotMatch(html(name, { id: "f" }), /aria-describedby/, `${name} names nothing unasked`)
  }
})

test("Input, Select and Textarea: a hidden label names the control and draws no label element", () => {
  for (const name of ["Input", "Select", "Textarea"]) {
    const out = html(name, { label: "Title", labelHidden: true })
    assert.match(out, /aria-label="Title"/, `${name} is named`)
    assert.doesNotMatch(out, /<label/, `${name} drew a label`)
    assert.doesNotMatch(out, /labelHidden/i, `${name} leaks the prop`)
    assert.match(html(name, { label: "Title" }), /<label[^>]*>Title<\/label>/, `${name} still draws a label by default`)
  }
})

test("Textarea: `face` picks monospace for code, and prose is the default", () => {
  assert.doesNotMatch(html("Textarea", {}), /font-mono/)
  assert.doesNotMatch(html("Textarea", { face: "prose" }), /font-mono/)
  assert.match(html("Textarea", { face: "code" }), /font-mono/)
})

test("Card: padding none draws no padding, for content that lays out its own", () => {
  assert.doesNotMatch(html("Card", { padding: "none" }, "x"), /\sp-\d/)
  assert.match(html("Card", {}, "x"), /\sp-6/)
})

test("Badge gained info and outline variants", () => {
  assert.ok(html("Badge", { variant: "info" }, "x").includes(tk.bgInfo))
  assert.match(html("Badge", { variant: "outline" }, "x"), /bg-transparent/)
})

test("a disabled Input looks disabled, and aria-invalid alone turns the border red", () => {
  const out = html("Input", { disabled: true, "aria-invalid": true })
  assert.match(out, /disabled:cursor-not-allowed/)
  assert.ok(out.includes(tk.invalidBorderDestructiveText), out)
})

test("Modal: a new onClose on re-render keeps the Escape listener on the page, and Escape calls the latest one", async () => {
  const removed = []
  const original = document.removeEventListener.bind(document)
  document.removeEventListener = (type, ...rest) => { removed.push(type); return original(type, ...rest) }
  const calls = []
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const render = (name) => act(async () => root.render(createElement(part("Modal"), { label: "m", onClose: () => calls.push(name) }, "x")))
  await render("first")
  await render("second")
  assert.deepEqual(removed.filter((type) => type === "keydown"), [])
  await act(async () => { document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })) })
  assert.deepEqual(calls, ["second"])
  await act(async () => root.unmount())
  assert.deepEqual(removed.filter((type) => type === "keydown"), ["keydown"])
  document.removeEventListener = original
})

test("Text: a span coloured by tone, as another element when asked", () => {
  assert.match(html("Text", {}, "x"), /^<span/)
  assert.ok(html("Text", {}, "x").includes(tk.textForeground))
  assert.ok(html("Text", { tone: "muted" }, "x").includes(tk.textMutedForeground))
  assert.ok(html("Text", { tone: "error" }, "x").includes(tk.textDestructiveText))
  assert.ok(html("Text", { tone: "accent" }, "x").includes(tk.textPrimaryText))
  assert.match(html("Text", { as: "p", className: "extra" }, "x"), /^<p[^>]*class="[^"]*extra/)
})

test("Label: a label with its for attribute and a tone", () => {
  const out = html("Label", { htmlFor: "f", tone: "muted" }, "Name")
  assert.match(out, /^<label[^>]*for="f"/)
  assert.ok(out.includes(tk.textMutedForeground))
  assert.ok(html("Label", {}, "Name").includes(tk.textForeground))
})

test("Image: an img with a border token, loaded lazily and decoded off the main thread unless told otherwise", () => {
  const out = html("Image", { src: "/a.png", alt: "" })
  assert.match(out, /^<img/)
  assert.match(out, /loading="lazy"/)
  assert.match(out, /decoding="async"/)
  assert.ok(out.includes(tk.borderBorder))
  assert.match(html("Image", { src: "/a.png", alt: "", loading: "eager" }), /loading="eager"/)
})

test("Surface: a div whose tone fills it and whose edge draws a border in the border token", () => {
  assert.doesNotMatch(html("Surface", {}, "x"), /\sborder(-[tblr])?\s|\sborder(-[tblr])?"/)
  assert.ok(html("Surface", { tone: "raised" }, "x").includes(tk.bgSecondary))
  assert.ok(html("Surface", { tone: "accent" }, "x").includes(tk.bgPrimary))
  const bottom = html("Surface", { edge: "bottom" }, "x")
  assert.match(bottom, /border-b/)
  assert.ok(bottom.includes(tk.borderBorder))
  assert.match(html("Surface", { edge: "all", as: "span" }, "x"), /^<span[^>]*class="[^"]*\bborder\b/)
})

test("FieldFrame: active lights its border and ring", () => {
  const lit = html("FieldFrame", { active: true }, "x")
  assert.match(lit, /\sring-2\s/)
  assert.ok(lit.includes(tk.ringRing20))
  assert.doesNotMatch(html("FieldFrame", {}, "x"), /\sring-2\s/)
})

/** A Popover inside an anchor, mounted with `props`; the outside element is where an outside press lands. */
async function popover(props) {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  const outside = document.createElement("button")
  document.body.append(outside)
  const Popover = part("Popover")
  await act(async () => root.render(createElement("div", { className: "relative" }, createElement("input", { id: "anchor-input" }), createElement(Popover, props, createElement("input", { id: "inside" })))))
  return { host, outside, unmount: () => act(async () => root.unmount()) }
}

test("Popover: with onDismiss, a press outside its anchor dismisses it and a press inside does not", async () => {
  const reasons = []
  const { host, outside, unmount } = await popover({ onDismiss: (r) => reasons.push(r) })
  await act(async () => { host.querySelector("#anchor-input").dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true })) })
  assert.deepEqual(reasons, [])
  await act(async () => { outside.dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true })) })
  assert.deepEqual(reasons, ["outside"])
  await unmount()
})

test("Popover: Escape dismisses it and hands focus to returnFocus once it has gone", async () => {
  const target = document.createElement("button")
  document.body.append(target)
  const reasons = []
  const { host, unmount } = await popover({ onDismiss: (r) => reasons.push(r), returnFocus: { current: target } })
  await act(async () => { host.querySelector("#inside").dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })) })
  assert.deepEqual(reasons, ["escape"])
  await unmount()
  assert.equal(document.activeElement, target)
})

test("Popover: focusOnOpen puts focus on that element as it opens, and no listeners are added without onDismiss", async () => {
  const added = []
  const original = document.addEventListener.bind(document)
  document.addEventListener = (type, ...rest) => { added.push(type); return original(type, ...rest) }
  const input = document.createElement("input")
  document.body.append(input)
  const { unmount } = await popover({ focusOnOpen: { current: input } })
  assert.equal(document.activeElement, input)
  assert.deepEqual(added.filter((t) => t === "mousedown" || t === "keydown"), [])
  await unmount()
  document.addEventListener = original
})

test("WithheldValue: a padlock for a value a field rule kept back, certain or hidden-or-empty", () => {
  const hidden = html("WithheldValue", { access: "hidden" })
  assert.match(hidden, /aria-label="Hidden by a field access rule"/)
  assert.match(hidden, /title="Hidden by a field access rule"/)
  assert.match(hidden, /role="img"/)
  assert.ok(hidden.includes(tk.textMutedForeground))
  assert.match(hidden, />\u{1F512}<\/span>$/u)
  const unknown = html("WithheldValue", { access: "unknown", className: "extra" })
  assert.match(unknown, /aria-label="Hidden by a field access rule, or empty"/)
  assert.match(unknown, /class="[^"]*extra[^"]*"/)
  assert.match(unknown, />\u{1F512}\?<\/span>$/u)
})

test("WithheldValue: a caller's own title and label win", () => {
  const out = html("WithheldValue", { access: "hidden", title: "Locked", "aria-label": "Locked field" })
  assert.match(out, /title="Locked"/)
  assert.match(out, /aria-label="Locked field"/)
})
