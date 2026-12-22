import type { BlockPath } from "@supatype/client/bindings"
import { planOverlay, type AddPlan, type BarPlan, type Box, type OverlayPlan, type OverlayView } from "./overlay-plan.js"

/** What the chrome asks the page to do. The bridge turns each into a message for Studio. */
export interface OverlayActions {
  move(field: string, from: BlockPath, to: BlockPath): void
  duplicate(field: string, path: BlockPath): void
  remove(field: string, path: BlockPath): void
  add(field: string, at: BlockPath): void
  /** The person pressed a block's handle: hold the chrome still, or redrawing it would cancel the drag. */
  dragStart(field: string, path: BlockPath): void
  /** The press or the drag is over: let the chrome follow the pointer again. */
  dragEnd(): void
}

export interface Overlay {
  render(view: OverlayView): void
  /** The element holding the chrome, so the editor can tell its own events from the page's. */
  host: HTMLElement
  destroy(): void
}

const CSS = `
:host{all:initial}
.layer{position:fixed;inset:0;pointer-events:none;font:12px/1 system-ui,sans-serif}
.outline{position:fixed;box-sizing:border-box;border:1px dashed #6366f1}
.outline.selected{border:2px solid #6366f1}
.bar{position:fixed;display:flex;align-items:center;gap:2px;padding:2px;background:#4f46e5;color:#fff;border-radius:4px;pointer-events:auto}
.label{padding:0 6px;white-space:nowrap}
button{all:unset;box-sizing:border-box;min-width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;border-radius:3px;cursor:pointer;color:#fff}
button:hover,button:focus-visible{background:#4338ca;outline:2px solid #fff}
button[disabled]{opacity:.4;cursor:default}
.handle{cursor:grab;-webkit-user-drag:element}
.add{position:fixed;transform:translate(-50%,-50%);padding:0 8px;background:#fff;color:#4f46e5;border:1px solid #4f46e5;border-radius:11px;pointer-events:auto;white-space:nowrap}
.add:hover,.add:focus-visible{background:#eef2ff}
`

function place(element: HTMLElement, box: Box): void {
  element.style.left = `${box.left}px`
  element.style.top = `${box.top}px`
  element.style.width = `${box.width}px`
  element.style.height = `${box.height}px`
}

function button(label: string, glyph: string, onClick: () => void, className = ""): HTMLButtonElement {
  const element = document.createElement("button")
  element.type = "button"
  element.className = className
  element.textContent = glyph
  element.setAttribute("aria-label", label)
  element.title = label
  element.addEventListener("click", (event) => {
    event.stopPropagation()
    onClick()
  })
  return element
}

function dragHandle(field: string, path: BlockPath, actions: OverlayActions): HTMLButtonElement {
  const handle = button("Drag to reorder", "\u283F", () => undefined, "handle")
  handle.draggable = true
  handle.addEventListener("pointerdown", () => actions.dragStart(field, path))
  handle.addEventListener("dragstart", (event) => {
    event.dataTransfer?.setData("text/plain", `${field}:${path.join(",")}`)
    actions.dragStart(field, path)
  })
  for (const done of ["pointerup", "dragend"]) handle.addEventListener(done, () => actions.dragEnd())
  return handle
}

function paintBar(bar: BarPlan, actions: OverlayActions): HTMLElement {
  const { field, path } = bar
  const last = path[path.length - 1] ?? 0
  const root = document.createElement("div")
  root.className = "bar"
  root.setAttribute("role", "toolbar")
  root.setAttribute("aria-label", `${bar.label} actions`)
  root.style.left = `${Math.max(bar.box.left, 0)}px`
  root.style.top = `${Math.max(bar.box.top - 26, 0)}px`
  const label = document.createElement("span")
  label.className = "label"
  label.textContent = bar.label
  const up = button("Move up", "\u2191", () => actions.move(field, path, [...path.slice(0, -1), last - 1]))
  const down = button("Move down", "\u2193", () => actions.move(field, path, [...path.slice(0, -1), last + 1]))
  up.disabled = !bar.canUp
  down.disabled = !bar.canDown
  const copy = button("Duplicate block", "\u29C9", () => actions.duplicate(field, path))
  const del = button("Delete block", "\u2715", () => actions.remove(field, path))
  root.append(label, dragHandle(field, path, actions), up, down, copy, del)
  return root
}

function paintAdd(add: AddPlan, actions: OverlayActions): HTMLElement {
  const element = button("Add block here", "+ Add block", () => actions.add(add.field, add.at), "add")
  element.style.left = `${add.x}px`
  element.style.top = `${add.y}px`
  return element
}

function paint(plan: OverlayPlan, actions: OverlayActions): HTMLElement[] {
  const outlines = plan.outlines.map(({ box, selected }) => {
    const element = document.createElement("div")
    element.className = selected ? "outline selected" : "outline"
    place(element, box)
    return element
  })
  return [
    ...outlines,
    ...(plan.bar === null ? [] : [paintBar(plan.bar, actions)]),
    ...plan.adds.map((add) => paintAdd(add, actions)),
  ]
}

function styleSheet(shadow: ShadowRoot): void {
  if ("adoptedStyleSheets" in shadow && typeof CSSStyleSheet !== "undefined" && "replaceSync" in CSSStyleSheet.prototype) {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(CSS)
    shadow.adoptedStyleSheets = [sheet]
    return
  }
  const style = document.createElement("style")
  style.textContent = CSS
  shadow.append(style)
}

/** Mount the one overlay layer: its own Shadow root, fixed to the viewport, above the page, clickable only where it has chrome. */
export function createOverlay(actions: OverlayActions): Overlay {
  const host = document.createElement("div")
  host.setAttribute("data-supatype-overlay", "")
  host.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none"
  const shadow = host.attachShadow({ mode: "open" })
  styleSheet(shadow)
  const layer = document.createElement("div")
  layer.className = "layer"
  shadow.append(layer)
  document.body.append(host)
  let drawn = ""
  return {
    host,
    render(view) {
      const plan = planOverlay(view)
      const key = JSON.stringify(plan)
      if (key === drawn) return
      drawn = key
      layer.replaceChildren(...paint(plan, actions))
    },
    destroy: () => host.remove(),
  }
}
