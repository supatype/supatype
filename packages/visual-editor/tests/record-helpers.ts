import { editMessage, livePreviewMessage, type RecordRef } from "@supatype/client/bindings"
import { deliver, type Framed } from "./helpers.js"

export const UNIT_1: RecordRef = { model: "unit", id: "1" }
export const UNIT_2: RecordRef = { model: "unit", id: "2" }

export const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()))

/** How many times its size the layer holding `element` draws its buttons. */
export function zoomOf(element: Element): string {
  const root = element.getRootNode()
  return root instanceof ShadowRoot && root.host instanceof HTMLElement ? root.host.style.getPropertyValue("--zoom") : ""
}

/** Two records, the first shown twice, with a link, a formatted value and a list of blocks. */
export function renderUnits(): void {
  document.body.innerHTML = `
    <article data-supatype-model="unit" data-supatype-record="1" id="one">
      <h2 data-supatype-field="name" id="name1">Cabin</h2>
      <p data-supatype-field="price" id="price1">£120 a night</p>
      <a href="/units/1" id="link1"><span data-supatype-field="summary" id="summary1">Quiet</span></a>
      <button id="save1">Save</button>
      <div data-supatype-blocks="sections">
        <section data-supatype-block="0" id="block1"><p data-supatype-field="copy" id="copy1">Copy</p><a href="/x" id="blocklink">more</a></section>
      </div>
    </article>
    <article data-supatype-model="unit" data-supatype-record="2" id="two">
      <h2 data-supatype-field="name" id="name2">Barn</h2>
      <button><span data-supatype-field="summary" id="summary2">Big</span></button>
    </article>
    <aside data-supatype-model="unit" data-supatype-record="1"><b data-supatype-field="name" id="again1">Cabin</b></aside>
    <p id="outside" data-supatype-field="name">Not of a record</p>`
}

export function values(changes: Record<string, unknown> = {}, id = "1"): Record<string, unknown> {
  return { id, name: "Cabin", price: 120, summary: "Quiet", sections: [{ type: "text", data: { copy: "Copy" } }], ...changes }
}

/** Studio opening a record: its values, then editing turned on for it. */
export function open(framed: Framed, record: RecordRef = UNIT_1, data: Record<string, unknown> = values()): void {
  deliver(livePreviewMessage("Unit", data), framed.studio)
  deliver(editMessage(true, record), framed.studio)
}

export function type(element: Element, text: string): void {
  element.textContent = text
  element.dispatchEvent(new Event("input", { bubbles: true }))
}
