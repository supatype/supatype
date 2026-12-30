import { lastIndex, siblingPath, type BlockPath } from "@supatype/client/bindings"
import type { Point } from "./drag.js"
import { OVERLAY_LAYER } from "./layers.js"
import type { EndPlan } from "./overlay-end.js"
import { planOverlay, type AddPlan, type BarPlan, type Box, type DragView, type EndLine, type OverlayPlan, type OverlayView, type TagPlan } from "./overlay-plan.js"

/** What the chrome asks the page to do. The bridge turns each into a message for Studio. */
export interface OverlayActions {
  move(field: string, from: BlockPath, to: BlockPath): void
  duplicate(field: string, path: BlockPath): void
  remove(field: string, path: BlockPath): void
  /** Add a block at `at`. With `line`, from the line that ends a list: see `EndLine`. */
  add(field: string, at: BlockPath, line?: EndLine): void
  /** The person pressed a block's handle at `at`: a drag may follow. */
  dragStart(field: string, path: BlockPath, at: Point): void
}

export interface Overlay {
  render(view: OverlayView): void
  /** Draw the block being dragged, or clear it with null. */
  drawDrag(view: DragView | null): void
  /** Draw the buttons and names `zoom` times their size, for a page shown that much smaller. */
  drawnAt(zoom: number): void
  /** The element holding the chrome, so the editor can tell its own events from the page's. */
  host: HTMLElement
  destroy(): void
}

/** Supatype's purple for what is pointed at, and white surfaces with a quiet border for the chrome, as Galley's bars are. */
const CSS = `
:host{all:initial}
.layer{position:fixed;inset:0;pointer-events:none;font:12px/1 system-ui}
.outline{position:fixed;box-sizing:border-box;border:1px solid rgba(109,40,217,.45);border-radius:6px}
.text{position:fixed;box-sizing:border-box;border-radius:4px;border:1px solid rgba(109,40,217,.45)}
.text.focused,.outline.selected{border:2px solid #6d28d9}
.tag{position:fixed;transform:translateX(-100%);padding:4px 8px;background:#6d28d9;color:#fff;border-radius:6px 6px 0 0;white-space:nowrap}
.bar{position:fixed;display:flex;align-items:center;gap:2px;padding:2px;background:#fff;color:#0f172a;border:1px solid #e2e8f0;border-radius:8px;box-shadow:0 8px 24px rgba(15,23,42,.14);pointer-events:auto}
.label{padding:0 8px;white-space:nowrap;font-weight:600}
button{all:unset;box-sizing:border-box;min-width:26px;height:26px;display:inline-flex;align-items:center;justify-content:center;border-radius:6px;cursor:pointer;color:#64748b}
button:hover,button:focus-visible{background:#f1f5f9;color:#0f172a}
button:focus-visible{outline:2px solid #6d28d9}
button[disabled]{opacity:.4;cursor:default}
.handle{cursor:grab;touch-action:none}
.handle:active{cursor:grabbing}
.source{position:fixed;box-sizing:border-box;border:2px dashed #6d28d9;border-radius:6px;background:rgba(109,40,217,.1)}
.line{position:fixed;background:#6d28d9;border-radius:2px;box-shadow:0 0 0 2px #fff}
.ghost{position:fixed;padding:6px 10px;background:#fff;color:#0f172a;border:1px solid #e2e8f0;border-radius:8px;box-shadow:0 8px 24px rgba(15,23,42,.14);white-space:nowrap}
.add{position:fixed;transform:translate(-50%,-100%);height:24px;padding:0 10px;background:#fff;border:1px solid #e2e8f0;border-radius:6px;box-shadow:0 1px 3px rgba(15,23,42,.14);pointer-events:auto;white-space:nowrap}
.add.after{transform:translate(-50%)}
.end{position:fixed;display:flex;align-items:center;justify-content:flex-end;gap:8px;font-size:16px}
.end>*{pointer-events:auto}
.bar,.tag,.add,.ghost,.end>*{scale:var(--zoom,1);transform-origin:0 0}
.end>.end-add{transform-origin:100% 50%}
.end-line{flex:1;justify-content:flex-start;white-space:nowrap;color:#94a3b8!important;background:none!important}
.end-add{height:24px;background:#0f172a!important;color:#fff!important}
`

/** A `div` of `className` covering `box`. */
export function boxElement(className: string, box: Box): HTMLElement {
  const element = document.createElement("div")
  element.className = className
  element.style.left = `${box.left}px`
  element.style.top = `${box.top}px`
  element.style.width = `${box.width}px`
  element.style.height = `${box.height}px`
  return element
}

export function button(label: string, glyph: string, onClick: () => void, className = ""): HTMLButtonElement {
  const element = document.createElement("button")
  element.type = "button"
  element.className = className
  element.textContent = glyph
  element.setAttribute("aria-label", label)
  element.title = label
  element.addEventListener("click", (event) => {
    event.stopPropagation()
    element.focus()
    onClick()
  })
  return element
}

/** Keep the pointer's events coming to `element` while it is held, even once it leaves the handle. Not every pointer can be captured. */
function capture(element: HTMLElement, pointerId: number): void {
  try {
    element.setPointerCapture(pointerId)
  } catch {
    // A pointer the browser no longer tracks: the page still sees its moves, so the drag goes on without it.
  }
}

function dragHandle(field: string, path: BlockPath, actions: OverlayActions): HTMLButtonElement {
  const handle = button("Drag to reorder", "\u283F", () => undefined, "handle")
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    capture(handle, event.pointerId)
    actions.dragStart(field, path, { x: event.clientX, y: event.clientY })
  })
  return handle
}

function paintBar(bar: BarPlan, actions: OverlayActions, zoom: number): HTMLElement {
  const { field, path } = bar
  const last = lastIndex(path)
  const root = document.createElement("div")
  root.className = "bar"
  root.setAttribute("role", "toolbar")
  root.setAttribute("aria-label", `${bar.label} actions`)
  root.style.left = `${Math.max(bar.box.left, 0)}px`
  root.style.top = `${Math.max(bar.box.top - 26 * zoom, 0)}px`
  const label = document.createElement("span")
  label.className = "label"
  label.textContent = bar.label
  const up = button("Move up", "\u2191", () => actions.move(field, path, siblingPath(path, last - 1)))
  const down = button("Move down", "\u2193", () => actions.move(field, path, siblingPath(path, last + 1)))
  up.disabled = !bar.canUp
  down.disabled = !bar.canDown
  const copy = button("Duplicate block", "\u29C9", () => actions.duplicate(field, path))
  const del = button("Delete block", "\u2715", () => actions.remove(field, path))
  root.append(label, dragHandle(field, path, actions), up, down, copy, del)
  return root
}

function paintTag(tag: TagPlan, zoom: number): HTMLElement {
  const element = document.createElement("div")
  element.className = "tag"
  element.textContent = tag.label
  element.style.left = `${tag.right}px`
  element.style.top = `${Math.max(tag.top - 20 * zoom, 0)}px`
  return element
}

function paintAdd(add: AddPlan, actions: OverlayActions): HTMLElement {
  // Outside the block, flush with its edge, so the button never covers the block's content and the pointer reaches it without leaving the block.
  const element = button("Add block here", "+ Add block", () => actions.add(add.field, add.at), add.after ? "add after" : "add")
  element.style.left = `${add.x}px`
  element.style.top = `${add.y}px`
  return element
}

/** The words on the line that ends a list. A click writes there; "/" on it asks which block. */
function endLine(write: () => void, choose: () => void): HTMLButtonElement {
  const words = "Type / to choose a block"
  const line = button(words, words, write, "end-line")
  line.addEventListener("keydown", (event) => {
    if (event.key !== "/") return
    event.preventDefault()
    choose()
  })
  return line
}

/** The end of a block list, as Galley's document draws it: the quiet line and a small dark "+". */
function paintEnd(end: EndPlan, actions: OverlayActions): HTMLElement {
  const root = boxElement("end", end)
  const insert = (plain: boolean): void => actions.add(end.field, end.at, { x: end.left, y: end.top + end.height, default: plain })
  const choose = (): void => insert(false)
  if (!end.compact) root.append(endLine(() => insert(true), choose))
  root.append(button("Add block here", "+", choose, "end-add"))
  return root
}

function paint(plan: OverlayPlan, actions: OverlayActions, zoom: number): HTMLElement[] {
  const outlines = plan.outlines.map(({ box, selected }) => boxElement(selected ? "outline selected" : "outline", box))
  return [
    ...outlines,
    ...plan.texts.map(({ box, focused }) => boxElement(focused ? "text focused" : "text", box)),
    ...(plan.tag === null ? [] : [paintTag(plan.tag, zoom)]),
    ...plan.adds.map((add) => paintAdd(add, actions)),
    ...plan.ends.map((end) => paintEnd(end, actions)),
    // Last, so it is on top: a narrow block's add button is centred over the toolbar's Move buttons.
    ...(plan.bar === null ? [] : [paintBar(plan.bar, actions, zoom)]),
  ]
}

function paintDrag(view: DragView): HTMLElement[] {
  const ghost = document.createElement("div")
  ghost.className = "ghost"
  ghost.textContent = view.label
  ghost.style.left = `${view.x + 12}px`
  ghost.style.top = `${view.y + 12}px`
  return [boxElement("source", view.source), ...(view.line === null ? [] : [boxElement("line", view.line)]), ghost]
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

const HOST_ATTRIBUTE = "data-supatype-overlay"

/** Whether `node` is edit chrome: the page sees a chrome layer's host, not what is inside it. */
export function isChrome(node: EventTarget | null): boolean {
  return node instanceof Element && node.closest(`[${HOST_ATTRIBUTE}]`) !== null
}

/** A layer of chrome: its own Shadow root, fixed to the viewport, above the page, clickable only where it has chrome. */
export function createLayer(): { host: HTMLElement; shadow: ShadowRoot; layer: HTMLElement } {
  const host = document.createElement("div")
  host.setAttribute(HOST_ATTRIBUTE, "")
  host.style.cssText = `position:fixed;inset:0;z-index:${OVERLAY_LAYER};pointer-events:none`
  const shadow = host.attachShadow({ mode: "open" })
  styleSheet(shadow)
  const layer = document.createElement("div")
  layer.className = "layer"
  shadow.append(layer)
  // A press moves no focus (the button takes it on click): a blur redraws the chrome, taking the button before its click.
  layer.onmousedown = () => false
  document.body.append(host)
  return { host, shadow, layer }
}

/** Draw a layer's buttons and names `zoom` times their size. */
export function zoomTo(host: HTMLElement, zoom: number): void {
  host.style.setProperty("--zoom", `${zoom}`)
}

/** Mount the editor's overlay layer. */
export function createOverlay(actions: OverlayActions): Overlay {
  const { host, shadow, layer } = createLayer()
  const dragLayer = document.createElement("div")
  dragLayer.className = "layer"
  shadow.append(dragLayer)
  let drawn = ""
  let zoom = 1
  return {
    host,
    render(view) {
      const plan = planOverlay(view)
      const key = JSON.stringify([plan, zoom])
      if (key === drawn) return
      drawn = key
      layer.replaceChildren(...paint(plan, actions, zoom))
    },
    drawDrag(view) {
      layer.style.visibility = view === null ? "" : "hidden"
      dragLayer.replaceChildren(...(view === null ? [] : paintDrag(view)))
    },
    drawnAt(next) {
      zoom = next
      zoomTo(host, zoom)
    },
    destroy: () => host.remove(),
  }
}
