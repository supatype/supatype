import { MARKER_ATTRIBUTES, MAX_BLOCK_PATH_DEPTH, type BlockPath, type BlockStep } from "@supatype/client/bindings"

/** The data attributes a page marks its content with. They are the whole contract; the custom elements only set them. */
export const ATTR = MARKER_ATTRIBUTES

export const BLOCKS_SELECTOR = `[${ATTR.blocks}]`
export const BLOCK_SELECTOR = `[${ATTR.block}]`

/** Where a block sits: the model's field it belongs to, and its path of named steps from that field. */
export interface BlockLocation {
  field: string
  path: BlockPath
}

/** Where a container's blocks start: the name of its field, and the path of the block holding it (empty at the top). */
interface ContainerLocation {
  field: string
  prefix: BlockPath
}

/** A non-empty marker value, or null. */
function nameOf(element: Element, attribute: string): string | null {
  const value = element.getAttribute(attribute)
  return value === null || value === "" ? null : value
}

function indexOf(block: Element): number | null {
  const index = Number(block.getAttribute(ATTR.block))
  return Number.isSafeInteger(index) && index >= 0 ? index : null
}

function nearest(from: Element | null, selector: string): Element | null {
  return from?.closest(selector) ?? null
}

/** The location of `list`'s blocks: its own name from `name`, under the block that holds it (the `holder`) when it is nested. */
function listLocation(name: string | null, holder: Element | null): ContainerLocation | null {
  if (name === null) return null
  if (holder === null) return { field: name, prefix: [] }
  const outer = blockLocation(holder)
  return outer === null ? null : { field: outer.field, prefix: [...outer.path] }
}

/**
 * A container names its own field, so a nested container's name is the field of the block that holds
 * it, and the path says which of a block's several blocks fields a block is in.
 */
function containerLocation(container: Element): ContainerLocation | null {
  return listLocation(nameOf(container, ATTR.blocks), nearest(container.parentElement, BLOCK_SELECTOR))
}

/** The location of the list a block with no marked container sits in, named by its own `blockOf`. */
function ownerLocation(block: Element): ContainerLocation | null {
  return listLocation(nameOf(block, ATTR.blockOf), nearest(block.parentElement, BLOCK_SELECTOR))
}

function withStep(where: ContainerLocation, step: BlockStep): BlockLocation | null {
  const path = [...where.prefix, step]
  return path.length > MAX_BLOCK_PATH_DEPTH ? null : { field: path[0]?.field ?? where.field, path }
}

/** The field and named path of `block`, or null when the markers do not add up to a valid path. */
export function blockLocation(block: Element): BlockLocation | null {
  const index = indexOf(block)
  if (index === null) return null
  const container = nearest(block.parentElement, BLOCKS_SELECTOR)
  const where = container !== null ? containerLocation(container) : ownerLocation(block)
  const name = container !== null ? nameOf(container, ATTR.blocks) : nameOf(block, ATTR.blockOf)
  return where === null || name === null ? null : withStep(where, { field: name, index })
}

/** Where a block at `index` of `container` would sit: the container's location with that step appended. */
export function containerInsertion(container: Element, index: number): BlockLocation | null {
  const where = containerLocation(container)
  const name = nameOf(container, ATTR.blocks)
  return where === null || name === null ? null : withStep(where, { field: name, index })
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

function pathKey(path: readonly BlockStep[]): string {
  return path.map((step) => `${step.field}:${step.index}`).join("/")
}

/** The block a Studio `select` names, or null when the page has none there. */
export function findBlock(field: string, path: readonly BlockStep[]): Element | null {
  const wanted = pathKey(path)
  for (const block of document.querySelectorAll(BLOCK_SELECTOR)) {
    const where = blockLocation(block)
    if (where !== null && where.field === field && pathKey(where.path) === wanted) return block
  }
  return null
}

/** The label shown on a block: its declared type, else its field and position. */
export function blockLabel(block: Element, where: BlockLocation): string {
  const type = block.getAttribute(ATTR.blockType)
  if (type !== null && type !== "") return type
  return `${where.field} ${(where.path[where.path.length - 1]?.index ?? 0) + 1}`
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
