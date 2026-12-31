import type { RecordRef } from "@supatype/client/bindings"
import { fieldLocation } from "./field-location.js"
import { ATTR, blockAt, BLOCKS_SELECTOR } from "./markers.js"
import { recordAt, RECORD_SELECTOR, shows } from "./records.js"
import { reloadPage } from "./reload.js"

/** The cancelable event a page listens for on `document` to read a saved record again itself. */
export const SAVED_EVENT = "supatype:saved"

/** The `detail` of `SAVED_EVENT`. */
export interface SavedDetail extends RecordRef {
  fields: string[]
}

/** How long saves must stop for before the page reloads, so a run of them gives one reload. */
const SETTLE_MS = 1500
const EDITABLE = "input,textarea,select,[contenteditable]:not([contenteditable=false]),[data-su-richtext-chrome]"
const MARKED = `[${ATTR.field}],${BLOCKS_SELECTOR}`

/** The model field a marked element shows, or null for a list of blocks inside another. */
function fieldOf(element: Element): string | null {
  if (element.hasAttribute(ATTR.field)) return fieldLocation(element)?.field ?? null
  return blockAt(element.parentElement) === null ? element.getAttribute(ATTR.blocks) : null
}

/** The marked elements that belong to `copy`, itself included. */
function markedIn(copy: Element): Element[] {
  const inside = [...copy.querySelectorAll(MARKED)].filter((element) => recordAt(element) === copy)
  return copy.matches(MARKED) ? [copy, ...inside] : inside
}

/** Whether the page shows `record` with one of `fields` as it was before the save. */
function isStale({ record, fields, painted }: Saved): boolean {
  const copies = [...document.querySelectorAll(RECORD_SELECTOR)].filter((element) => shows(element, record))
  if (copies.length === 0) return false
  const marked = copies.flatMap(markedIn)
  return fields.some((field) => {
    const showing = marked.filter((element) => fieldOf(element) === field)
    return showing.length === 0 || showing.some((element) => !painted.has(element) && !element.matches("[data-supatype-editing]"))
  })
}

/** Whether the person is typing in this page. */
function isTyping(): boolean {
  return document.hasFocus() && document.activeElement?.closest(EDITABLE) != null
}

export interface Saved {
  record: RecordRef
  fields: string[]
  painted: WeakSet<Element>
}

/** Tells the page a record was saved, and reloads it when nothing else brings what it shows up to date. */
export class SaveFollower {
  private timer: ReturnType<typeof setTimeout> | undefined

  follow(saved: Saved): void {
    const detail: SavedDetail = { ...saved.record, fields: saved.fields }
    const event = new CustomEvent(SAVED_EVENT, { bubbles: true, composed: true, cancelable: true, detail })
    if (document.dispatchEvent(event) && isStale(saved)) this.reload()
  }

  stop(): void {
    clearTimeout(this.timer)
  }

  private reload(): void {
    this.stop()
    this.timer = setTimeout(() => (isTyping() ? this.reload() : reloadPage()), SETTLE_MS)
  }
}
