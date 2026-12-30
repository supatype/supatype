/**
 * "Point and ask" in the app builder's preview: while the framing Studio has it on, the part under the
 * pointer is outlined, and a click or Enter describes that part to Studio. The app's own handlers see
 * none of it. Only a description is sent: never markup, never what is typed into a field.
 */
import { isObject } from "./objects.js"
import { boxElement, createLayer, isChrome } from "./overlay.js"
import { boxOf } from "./overlay-plan.js"
import { describePart } from "./pick-describe.js"

/** The page's own handlers never see these while picking. */
const HIDDEN_FROM_APP = [
  "pointerdown", "pointerup", "pointerover", "mousedown", "mouseup", "mouseover", "mouseout",
  "touchstart", "touchend", "click", "dblclick", "auxclick", "contextmenu", "dragstart", "submit",
  "focusin", "keydown", "keyup",
] as const
/** Of those, the ones whose own effect must not happen either. A touch keeps it, so the page scrolls. */
const PREVENTED: ReadonlySet<string> = new Set(["mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "dragstart", "submit"])
const KEYS: ReadonlySet<string> = new Set(["Enter", " ", "Escape"])
const LINE = 2

interface PickerHost {
  send(message: object): void
  /** Picking is over, ended from the page. */
  ended(): void
}

/** One round of picking: from Studio's start until a pick, Escape or Studio's stop. */
class Picker {
  private readonly layer = createLayer()
  private readonly listening = new AbortController()
  private target: Element | null = null
  /** The part Enter was pressed on: it is picked when the key comes up, so the app sees neither. */
  private pressed: Element | null = null

  constructor(private readonly host: PickerHost, private readonly zoom: number) {
    const { signal } = this.listening
    window.addEventListener("scroll", this.draw, { capture: true, passive: true, signal })
    window.addEventListener("resize", this.draw, { signal })
  }

  destroy(): void {
    this.listening.abort()
    this.layer.host.remove()
  }

  take(event: Event): void {
    event.stopImmediatePropagation()
    if (event instanceof KeyboardEvent) return this.key(event)
    if (PREVENTED.has(event.type)) event.preventDefault()
    const at = partAt(event.target)
    if (at === null) return
    if (event.type === "mouseover" || event.type === "focusin") this.outline(at)
    else if (event.type === "click" && event instanceof MouseEvent) this.pick(at, event.ctrlKey || event.metaKey)
  }

  private key(event: KeyboardEvent): void {
    if (!KEYS.has(event.key)) return
    event.preventDefault()
    const down = event.type === "keydown"
    if (event.key === "Escape" && down) return this.end({ type: "supatype:pick-ended" })
    if (event.key !== "Enter") return
    const at = partAt(event.target)
    if (down) this.pressed = at === document.body ? null : at
    else if (at !== null && at === this.pressed) this.pick(at, event.ctrlKey || event.metaKey)
  }

  private pick(element: Element, more: boolean): void {
    const message = { type: "supatype:picked", part: describePart(element), more }
    if (more) this.host.send(message)
    else this.end(message)
  }

  private end(message: object): void {
    this.destroy()
    this.host.ended()
    this.host.send(message)
  }

  private outline(element: Element): void {
    this.target = element
    this.draw()
  }

  private readonly draw = (): void => {
    if (this.target === null || !this.target.isConnected) return this.layer.layer.replaceChildren()
    const outline = boxElement("outline selected", boxOf(this.target))
    outline.style.borderWidth = `${LINE * this.zoom}px`
    this.layer.layer.replaceChildren(outline)
  }
}

/** The part an event points at: the element itself, or the whole drawing it is a piece of. Never edit chrome. */
function partAt(node: EventTarget | null): Element | null {
  if (!(node instanceof Element) || isChrome(node)) return null
  return node.closest("svg") ?? node
}

/** How many times thicker the outline is drawn, for a page shown at `scale` of its size. */
const zoomOf = (scale: unknown): number => (typeof scale === "number" && scale > 0 && scale < 1 ? 1 / scale : 1)

/**
 * Listens for the framing Studio, at a trusted origin, to start and stop picking, and answers that
 * origin alone. Call it before the app's scripts run, so that these listeners come before the app's.
 * Returns the way to undo it all.
 */
export function listenForPicks(trusted: ReadonlySet<string>): () => void {
  let picker: Picker | null = null
  const stop = (): void => {
    picker?.destroy()
    picker = null
  }
  const start = (origin: string, scale: unknown): void => {
    stop()
    const send = (message: object): void => window.parent.postMessage(message, origin)
    picker = new Picker({ send, ended: () => (picker = null) }, zoomOf(scale))
    send({ type: "supatype:pick-started" })
  }
  const onMessage = (event: MessageEvent): void => {
    const data: unknown = event.data
    if (event.source !== window.parent || !trusted.has(event.origin) || !isObject(data)) return
    if (data["type"] !== "supatype:pick-start" && data["type"] !== "supatype:pick-stop") return
    // The app's own listeners have no use for these.
    event.stopImmediatePropagation()
    if (data["type"] === "supatype:pick-start") start(event.origin, data["scale"])
    else stop()
  }
  const onEvent = (event: Event): void => picker?.take(event)
  window.addEventListener("message", onMessage, true)
  for (const type of HIDDEN_FROM_APP) window.addEventListener(type, onEvent, true)
  // A page that has just loaded: a Studio that was picking on the one before starts again.
  for (const origin of trusted) window.parent.postMessage({ type: "supatype:pick-loaded" }, origin)
  return () => {
    window.removeEventListener("message", onMessage, true)
    for (const type of HIDDEN_FROM_APP) window.removeEventListener(type, onEvent, true)
    stop()
  }
}
