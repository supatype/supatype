import { MARKER_ATTRIBUTES, MAX_BLOCK_PATH_DEPTH, type BlockPath } from "@supatype/client/bindings"

/** The data attributes a page marks its content with. They are the whole contract; the custom elements only set them. */
export const ATTR = MARKER_ATTRIBUTES

export const BLOCKS_SELECTOR = `[${ATTR.blocks}]`
export const BLOCK_SELECTOR = `[${ATTR.block}]`

/** Where a block sits: the field it belongs to and its index path from that field. */
export interface BlockLocation {
  field: string
  path: BlockPath
}

/** Where a container's blocks start: the field, and the path of the block holding the container (empty at the top). */
interface ContainerLocation {
  field: string
  prefix: BlockPath
}

function indexOf(block: Element): number | null {
  const index = Number(block.getAttribute(ATTR.block))
  return Number.isSafeInteger(index) && index >= 0 ? index : null
}

function nearest(from: Element | null, selector: string): Element | null {
  return from?.closest(selector) ?? null
}

function containerLocation(container: Element): ContainerLocation | null {
  const holder = nearest(container.parentElement, BLOCK_SELECTOR)
  if (holder === null) {
    const field = container.getAttribute(ATTR.blocks)
    return field === null || field === "" ? null : { field, prefix: [] }
  }
  const outer = blockLocation(holder)
  return outer === null ? null : { field: outer.field, prefix: outer.path }
}

/** The field and index path of `block`, or null when the markers do not add up to a valid path. */
export function blockLocation(block: Element): BlockLocation | null {
  const index = indexOf(block)
  if (index === null) return null
  const container = nearest(block.parentElement, BLOCKS_SELECTOR)
  const of = block.getAttribute(ATTR.blockOf)
  const where = container !== null ? containerLocation(container) : of !== null && of !== "" ? { field: of, prefix: [] } : null
  if (where === null) return null
  const path = [...where.prefix, index]
  return path.length > MAX_BLOCK_PATH_DEPTH ? null : { field: where.field, path }
}

/** Where a block at `index` of `container` would sit: the container's location with `index` appended. */
export function containerInsertion(container: Element, index: number): BlockLocation | null {
  const where = containerLocation(container)
  if (where === null) return null
  const path = [...where.prefix, index]
  return path.length > MAX_BLOCK_PATH_DEPTH ? null : { field: where.field, path }
}

/** The blocks that belong directly to `container`, in document order. */
export function blocksOf(container: Element): Element[] {
  return [...container.querySelectorAll(BLOCK_SELECTOR)].filter(
    (block) => nearest(block.parentElement, BLOCKS_SELECTOR) === container,
  )
}

/** The innermost block containing `node`, or null. */
export function blockAt(node: EventTarget | null): Element | null {
  return node instanceof Element ? node.closest(BLOCK_SELECTOR) : null
}

/** The block a Studio `select` names, or null when the page has none there. */
export function findBlock(field: string, path: readonly number[]): Element | null {
  const wanted = path.join(",")
  for (const block of document.querySelectorAll(BLOCK_SELECTOR)) {
    const where = blockLocation(block)
    if (where !== null && where.field === field && where.path.join(",") === wanted) return block
  }
  return null
}

/** The label shown on a block: its declared type, else its field and position. */
export function blockLabel(block: Element, where: BlockLocation): string {
  const type = block.getAttribute(ATTR.blockType)
  if (type !== null && type !== "") return type
  return `${where.field} ${(where.path[where.path.length - 1] ?? 0) + 1}`
}

/**
 * The page rectangle of `element`. A custom element's host is `display: contents` and has no box of
 * its own, so it takes the union of its children's.
 */
export function rectOf(element: Element): DOMRect {
  const own = element.getBoundingClientRect()
  if (getComputedStyle(element).display !== "contents") return own
  const rects = [...element.children].map(rectOf).filter((rect) => rect.width > 0 || rect.height > 0)
  if (rects.length === 0) return own
  const left = Math.min(...rects.map((rect) => rect.left))
  const top = Math.min(...rects.map((rect) => rect.top))
  const right = Math.max(...rects.map((rect) => rect.right))
  const bottom = Math.max(...rects.map((rect) => rect.bottom))
  return new DOMRect(left, top, right - left, bottom - top)
}
