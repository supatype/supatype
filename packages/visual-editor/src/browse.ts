import type { RecordRef } from "@supatype/client/bindings"
import { ATTR, blockAt, INTERACTIVE } from "./markers.js"
import { boxElement, button, createLayer, isChrome, zoomTo } from "./overlay.js"
import { boxOf, type Box } from "./overlay-plan.js"
import { recordAt, RECORD_SELECTOR, refOf } from "./records.js"
import { fieldLocation } from "./field-location.js"
import type { Scope } from "./scope.js"

const FIELD = `[${ATTR.field}]`
const RICH = "[data-supatype-editing]"
const PENCIL = 32
const MARKERS = new Set<string>(Object.values(ATTR))

/** Something marked that can be edited: a record, or one of its fields. */
export interface Target {
  element: Element
  record: RecordRef
  /** The model's field, or null for the record itself. */
  field: string | null
  label: string
}

export interface BrowseHost {
  scope(): Scope
  /** The person picked `target`. */
  picked(target: Target): void
}

/** The innermost marked field holding `node`, else the record holding it, else null. */
function targetAt(node: EventTarget | null): Target | null {
  const holder = recordAt(node)
  const record = holder === null ? null : refOf(holder)
  if (!(node instanceof Element) || holder === null || record === null) return null
  const marked = node.closest(FIELD)
  const element = marked !== null && holder.contains(marked) ? marked : null
  const at = element === null ? null : fieldLocation(element)
  if (element === null || at === null) return { element: holder, record, field: null, label: `Edit ${record.model}` }
  return { element, record, field: at.field, label: `Edit ${element.getAttribute(ATTR.field)}` }
}

/** Whether `change` can leave a field without its tab stop: an element came or went, or a marker changed. */
function movesStops({ type, attributeName, addedNodes, removedNodes }: MutationRecord): boolean {
  if (type === "attributes") return attributeName !== null && MARKERS.has(attributeName)
  return [...addedNodes, ...removedNodes].some((node) => node instanceof Element)
}

/** Whether the person has text selected in `element`, so their click was the end of a selection. */
function selectingText(element: Element): boolean {
  const selection = getSelection()
  return selection !== null && !selection.isCollapsed && selection.rangeCount > 0 && selection.getRangeAt(0).intersectsNode(element)
}

/**
 * While browsing, outlines the record or field under the pointer with a pencil to edit it, and opens
 * a marked field that is clicked outside every link and control.
 */
export class Browse {
  private readonly layer = createLayer()
  private readonly listening = new AbortController()
  private readonly observer = new MutationObserver((changes) => {
    this.stale ||= changes.some(movesStops)
    this.schedule()
  })
  /** The page changed in a way that calls for looking for tab stops again. */
  private stale = false
  /** The fields given a tab stop, so they can be reached from the keyboard. */
  private readonly stops = new Set<Element>()
  private target: Target | null = null
  private drawn = ""
  /** How much larger the pencil is drawn, so that it keeps its size where the page is shown smaller. */
  private zoom = 1
  private frame = 0

  constructor(private readonly host: BrowseHost) {
    this.listen()
    this.observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true })
    this.addStops()
  }

  private listen(): void {
    const { signal } = this.listening
    document.addEventListener("click", this.onClick, { capture: true, signal })
    document.addEventListener("keydown", this.onKey, { capture: true, signal })
    document.addEventListener("mouseover", this.onPoint, { signal })
    document.addEventListener("focusin", this.onPoint, { signal })
    document.addEventListener("mouseout", this.onLeave, { signal })
    window.addEventListener("scroll", this.schedule, { capture: true, passive: true, signal })
    window.addEventListener("resize", this.schedule, { signal })
  }

  destroy(): void {
    this.listening.abort()
    this.observer.disconnect()
    cancelAnimationFrame(this.frame)
    this.layer.host.remove()
    for (const element of this.stops) element.removeAttribute("tabindex")
    this.stops.clear()
  }

  /** The page is shown `zoom` times smaller than it is. */
  drawnAt(zoom: number): void {
    this.zoom = zoom
    zoomTo(this.layer.host, zoom)
    this.schedule()
  }

  /** Draw again after the page or what is being edited changed. */
  readonly schedule = (): void => {
    if (this.frame !== 0) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      if (this.stale) this.addStops()
      this.draw()
    })
  }

  private addStops(): void {
    this.stale = false
    for (const element of document.querySelectorAll(`${RECORD_SELECTOR} ${FIELD}, ${RECORD_SELECTOR}${FIELD}`)) {
      if (element.hasAttribute("tabindex") || element.closest(INTERACTIVE) !== null) continue
      element.setAttribute("tabindex", "0")
      this.stops.add(element)
    }
  }

  /** Whether the editor of the open record already answers for `target`: its blocks and rich text. */
  private editorOwns({ element }: Target): boolean {
    const scope = this.host.scope()
    return scope.record !== null && scope.holds(element) && (blockAt(element) !== null || element.closest(RICH) !== null)
  }

  /** Whether the editor of the open record already draws its own outline on `target`. */
  private editorDraws(target: Target): boolean {
    const scope = this.host.scope()
    const open = scope.record !== null && scope.holds(target.element)
    return open && (target.field === null || target.element.hasAttribute("contenteditable") || this.editorOwns(target))
  }

  private readonly onPoint = (event: Event): void => {
    if (isChrome(event.target)) return
    this.target = targetAt(event.target)
    this.draw()
  }

  private readonly onLeave = (event: MouseEvent): void => {
    if (event.relatedTarget !== null || isChrome(event.target)) return
    this.target = null
    this.draw()
  }

  private readonly onClick = (event: MouseEvent): void => {
    const at = event.target
    if (isChrome(at) || !(at instanceof Element) || at.closest(INTERACTIVE) !== null) return
    this.open(event, targetAt(at))
  }

  private readonly onKey = (event: KeyboardEvent): void => {
    const at = event.target
    if (event.key !== "Enter" || !(at instanceof Element) || !this.stops.has(at) || at.hasAttribute("contenteditable")) return
    this.open(event, targetAt(at))
  }

  /** Open the field `target` names, keeping the page from acting on the same click or key. */
  private open(event: Event, target: Target | null): void {
    if (target === null || target.field === null || selectingText(target.element) || this.editorOwns(target)) return
    event.preventDefault()
    event.stopPropagation()
    this.host.picked(target)
  }

  private draw(): void {
    if (this.target !== null && !this.target.element.isConnected) this.target = null
    const target = this.target === null || this.editorDraws(this.target) ? null : this.target
    const box = target === null ? null : boxOf(target.element)
    const key = JSON.stringify([box, target?.label, this.zoom])
    if (key === this.drawn) return
    this.drawn = key
    this.layer.layer.replaceChildren(...(target === null || box === null ? [] : this.paint(target, box)))
  }

  /** The outline, and the pencil just above its top right corner, or inside it when there is no room above. */
  private paint(target: Target, box: Box): HTMLElement[] {
    const bar = document.createElement("div")
    bar.className = "bar"
    const size = PENCIL * this.zoom
    const top = box.top < size ? box.top : box.top - size
    bar.style.cssText = `left:${Math.max(box.left + box.width - size, 0)}px;top:${Math.max(top, 0)}px`
    bar.append(button(target.label, "\u270E", () => this.host.picked(target)))
    return [boxElement("outline", box), bar]
  }
}
