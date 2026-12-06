// The fixture page: every part, in every variant, size and state that draws a colour, rendered to
// server markup from the built package. Each case is one part in one state.
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { createElement } from "react"
import { renderToString } from "react-dom/server"

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const ui = await import(pathToFileURL(join(pkgDir, "dist/index.js")).href)

const noop = () => {}
const BADGES = ["default", "success", "warning", "danger", "purple", "info", "outline"]
const BUTTONS = ["primary", "secondary", "ghost", "danger"]
const el = (name, props, ...children) => ({ name: `${name} ${JSON.stringify(props)}`, element: createElement(ui[name], props, ...children) })

/** @returns {{ name: string, element: import("react").ReactElement }[]} */
export function fixtureCases() {
  return [
    ...BUTTONS.flatMap((variant) => [el("Button", { variant }, "x"), el("ButtonLink", { href: "/", variant }, "x"), el("IconButton", { label: "x", variant }, "x")]),
    ...BADGES.map((variant) => el("Badge", { variant }, "x")),
    el("Input", { label: "L" }), el("Input", { label: "L", error: "E" }), el("Input", { disabled: true }), el("Input", { "aria-invalid": true }),
    el("Select", { label: "L", error: "E" }, createElement("option", null, "a")), el("Select", { disabled: true }),
    el("Textarea", { label: "L", face: "code" }), el("Textarea", { error: "E" }), el("Textarea", { disabled: true }),
    el("Checkbox", { label: "L" }), el("Checkbox", { label: "L", error: "E" }),
    el("Card", {}, "x"), el("Skeleton", {}), el("Avatar", { initials: "AB" }), el("CodeBlock", {}, "x"), el("Popover", {}, "x"),
    el("DropZone", {}, "x"), el("DropZone", { active: true }, "x"), el("FieldFrame", {}, "x"), el("FileInput", { onFiles: noop }),
    el("Modal", { label: "m", onClose: noop }, "x"),
    el("Switch", { checked: true, onChange: noop, label: "s" }), el("Switch", { checked: false, onChange: noop, label: "s" }),
    el("TextLink", { href: "/" }, "x"), el("TextLink", { tone: "muted", href: "/" }, "x"), el("TextLink", {}, "x"), el("TextLink", { tone: "muted" }, "x"),
    el("ListButton", {}, "x"), el("ListButton", { selected: true }, "x"), el("DisclosureButton", { open: true }, "x"),
    {
      name: "Table",
      element: createElement(ui.Table, null,
        createElement(ui.THead, null, createElement(ui.Tr, null, createElement(ui.Th, null, "h"))),
        createElement(ui.TBody, null, createElement(ui.Tr, null, createElement(ui.Td, null, "c")))),
    },
  ]
}

/** The class list of every element that has one, in document order, for each case. */
export function renderedClassLists() {
  return fixtureCases().map(({ name, element }) => {
    const html = renderToString(element)
    return { name, elements: [...html.matchAll(/ class="([^"]*)"/g)].map((m) => m[1].split(/\s+/).filter(Boolean)) }
  })
}
