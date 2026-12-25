import { vi, type MockInstance } from "vitest"

export const STUDIO = "https://studio.example.com"

const UNFRAMED = Object.getOwnPropertyDescriptor(window, "parent")

export interface Framed {
  /** The window framing the page: what `window.parent` is, and what a message must come from. */
  studio: Window
  /** Every message the page posted to it, with the origin it targeted. */
  posted: MockInstance<Window["postMessage"]>
}

/** Make this document believe it is framed by another window, as it is inside Studio's preview pane. */
export function frameThisPage(): Framed {
  const frame = document.createElement("iframe")
  document.body.append(frame)
  const studio = frame.contentWindow
  if (studio === null) throw new Error("jsdom gave the iframe no window")
  Object.defineProperty(window, "parent", { value: studio, configurable: true })
  return { studio, posted: vi.spyOn(studio, "postMessage") }
}

export function unframeThisPage(): void {
  if (UNFRAMED === undefined) throw new Error("jsdom has no window.parent to restore")
  Object.defineProperty(window, "parent", UNFRAMED)
}

/** Deliver `data` to the page as a `message` event from `source` at `origin`. */
export function deliver(data: unknown, source: Window, origin = STUDIO): void {
  window.dispatchEvent(new MessageEvent("message", { data, origin, source }))
}

/** The messages posted so far, without their target origins. */
export function sent(posted: Framed["posted"]): unknown[] {
  return posted.mock.calls.map(([message]): unknown => message)
}

export function overlayRoot(): ShadowRoot | null {
  return document.querySelector("[data-supatype-overlay]")?.shadowRoot ?? null
}

export function chromeButton(label: string): HTMLButtonElement {
  const found = overlayRoot()?.querySelector(`button[aria-label="${label}"]`)
  if (!(found instanceof HTMLButtonElement)) throw new Error(`no "${label}" button in the overlay`)
  return found
}

export function hover(element: Element): void {
  element.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
}

export function click(element: Element): MouseEvent {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true })
  element.dispatchEvent(event)
  return event
}

/** A page with a top-level `sections` container of three blocks, the first of which holds a nested `items` container of two. */
export function renderPage(): void {
  document.body.innerHTML = `
    <main data-supatype-blocks="sections">
      <section data-supatype-block="0" data-supatype-block-type="Hero">
        <ul data-supatype-blocks="items">
          <li data-supatype-block="0">a</li>
          <li data-supatype-block="1">b</li>
        </ul>
      </section>
      <section data-supatype-block="1">two</section>
      <section data-supatype-block="2">three</section>
    </main>`
}

export function el(selector: string): Element {
  const found = document.querySelector(selector)
  if (found === null) throw new Error(`nothing matches ${selector}`)
  return found
}
