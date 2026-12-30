import { recordKey, type RecordRef } from "@supatype/client/bindings"
import { ATTR } from "./markers.js"

/** The element that shows one record. Fields and blocks inside belong to that record. */
export const RECORD_SELECTOR = `[${ATTR.model}]`

/** The element of the record holding `node`, or null. */
export function recordAt(node: EventTarget | null): Element | null {
  return node instanceof Element ? node.closest(RECORD_SELECTOR) : null
}

/** The record `element` is marked as showing, or null when its model marker is empty. */
export function refOf(element: Element): RecordRef | null {
  const model = element.getAttribute(ATTR.model)
  const id = element.getAttribute(ATTR.record)
  if (model === null || model === "") return null
  return { model, ...(id !== null && id !== "" && { id }) }
}

/** Whether `element` is marked as showing `record`. */
export function shows(element: Element, record: RecordRef): boolean {
  const ref = refOf(element)
  return ref !== null && recordKey(ref) === recordKey(record)
}
