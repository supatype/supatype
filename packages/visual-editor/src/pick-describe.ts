/** The part of a page a person pointed at, in a few short words Studio can put in a message. */
import { ATTR } from "./markers.js"

/** The most characters of each piece. Studio refuses anything longer (apps/studio/src/builder/pointed.ts in Cloud). */
const CUT = { path: 200, tag: 40, role: 40, label: 100, text: 200, segment: 60, selector: 300, marker: 100 }
/** Levels of the CSS path, and classes named at each. */
const LEVELS = 6
const CLASSES = 3
/** The most nodes read for one part's words, so that picking a whole long page stays quick. */
const MOST_NODES = 2000
/** What holds no words a person sees, or holds what they typed or chose. */
const UNREAD = "script,style,noscript,template,textarea,select,option"

const cut = (text: string, most: number): string => text.replace(/\s+/g, " ").trim().slice(0, most)

/** Whether a node's words are read, skipping all inside what is not shown. */
function readable(node: Node): number {
  if (node instanceof Element) {
    return node.matches(UNREAD) || getComputedStyle(node).display === "none" ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP
  }
  const holder = node.parentElement
  return holder !== null && getComputedStyle(holder).visibility === "hidden" ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
}

/** The nearest element at or above `element` that stands on lines of its own, going no higher than `root`. */
function blockOf(element: Element, root: Element): Element {
  let at = element
  while (at !== root && at.parentElement !== null && !/^(block|flex|grid|list-item|table)/.test(getComputedStyle(at).display)) at = at.parentElement
  return at
}

/** The words shown in `element`, never what a field holds. Words of different blocks are kept apart. */
function shownText(element: Element): string {
  if (element.closest(UNREAD) !== null) return ""
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, readable)
  let text = ""
  let last: Element | null = null
  for (let read = 0; read < MOST_NODES && text.length <= CUT.text * 2; read++) {
    const node = walker.nextNode()
    if (node === null) break
    const block = node.parentElement === null ? element : blockOf(node.parentElement, element)
    text += `${last !== null && block !== last ? " " : ""}${node.textContent ?? ""}`
    last = block
  }
  return cut(text, CUT.text)
}

/** What the page calls the element, where it says: never a field's value. */
function labelOf(element: Element): string {
  const named = element.getAttribute("aria-label") ?? element.getAttribute("alt") ?? element.getAttribute("title")
  if (named !== null) return cut(named, CUT.label)
  const labels = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement
    ? element.labels?.[0]
    : undefined
  return cut(labels ? shownText(labels) : element.getAttribute("placeholder") ?? "", CUT.label)
}

function segment(element: Element): string {
  const tag = element.tagName.toLowerCase()
  const classes = [...element.classList].slice(0, CLASSES).map((name) => `.${name}`).join("")
  return `${tag}${element.id ? `#${element.id}` : classes}`.slice(0, CUT.segment)
}

/** A short CSS path to the element, from the nearest levels below the body. */
function selectorOf(element: Element): string {
  const segments: string[] = []
  for (let at: Element | null = element; at !== null && segments.length < LEVELS; at = at.parentElement) {
    if (at === document.body || at === document.documentElement) break
    segments.unshift(segment(at))
  }
  return (segments.join(" > ") || element.tagName.toLowerCase()).slice(-CUT.selector)
}

/** The Galley markers of the element or what holds it. A field is only of the record it is in. */
function markersOf(element: Element): Record<string, string> {
  const record = element.closest(`[${ATTR.model}]`)
  const marked = element.closest(`[${ATTR.field}]`)
  const field = marked !== null && (record === null || record.contains(marked)) ? marked : null
  const found = {
    model: record?.getAttribute(ATTR.model),
    record: record?.getAttribute(ATTR.record),
    field: field?.getAttribute(ATTR.field),
  }
  return Object.fromEntries(Object.entries(found).flatMap(([name, value]) => (value ? [[name, cut(value, CUT.marker)]] : [])))
}

export function describePart(element: Element): Record<string, string> {
  const role = cut(element.getAttribute("role") ?? "", CUT.role)
  const label = labelOf(element)
  return {
    path: location.pathname.slice(0, CUT.path),
    tag: element.tagName.toLowerCase().slice(0, CUT.tag),
    ...(role !== "" && { role }),
    ...(label !== "" && { label }),
    text: shownText(element),
    selector: selectorOf(element),
    ...markersOf(element),
  }
}
