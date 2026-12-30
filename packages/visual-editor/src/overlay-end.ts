import type { BlockPath } from "@supatype/client/bindings"
import { rounded, type Point } from "./drag.js"
import { blocksOf, containerInsertion, rectOf, BLOCKS_SELECTOR } from "./markers.js"
import type { Box } from "./overlay-plan.js"

/** The line after a list's last block, where a new block is written from. */
export interface EndPlan extends Box {
  /** No room under the list for the line: only the plus is drawn, out of the way of the page's text. */
  compact: boolean
  field: string
  at: BlockPath
}

/** The line's height, and the least room it is drawn in: less than that leaves only the plus. */
const LINE = 32
const ROOM = 22
const PLUS = 24
/** How far above and below the end of a list the pointer still counts as being at it. */
const ABOVE = 16
const BELOW = 40

interface ListEnd {
  container: Element
  blocks: Element[]
  left: number
  right: number
  bottom: number
}

/** Where `container`'s blocks end. An empty list with no box of its own takes its parent's width. */
function endOf(container: Element): ListEnd {
  const blocks = blocksOf(container)
  const own = rectOf(container)
  const { left, right, top } = own.width === 0 ? rectOf(container.parentElement ?? container) : own
  const bottom = blocks.length === 0 ? top : Math.max(...blocks.map((block) => rectOf(block).bottom))
  return { container, blocks, left, right, bottom }
}

function isAt({ left, right, bottom }: ListEnd, at: Point): boolean {
  return at.x >= left && at.x <= right && at.y >= bottom - ABOVE && at.y <= bottom + BELOW
}

/** True for page content that starts below the list's end and shares some of its width. The editor's own layers never do: they are fixed over the whole window, or have no box. */
function isUnder(element: Element, { left, right, bottom }: ListEnd): boolean {
  const rect = rectOf(element)
  return rect.width > 0 && rect.height > 0 && rect.top >= bottom - 1 && rect.left < right && rect.right > left
}

/** The top of the first thing the page draws under the list, or Infinity with nothing there. */
function nextTop(end: ListEnd): number {
  let top = Infinity
  let node: Element | null = end.blocks[end.blocks.length - 1] ?? end.container
  for (; node !== null && node !== document.body; node = node.parentElement) {
    for (let next = node.nextElementSibling; next !== null; next = next.nextElementSibling) {
      if (isUnder(next, end)) top = Math.min(top, rectOf(next).top)
    }
  }
  return top
}

/** The plus alone: beside the last block in the margin, as far in as the window needs it to be. */
function compactBox({ right, bottom }: ListEnd): Box {
  return rounded(Math.min(right + 4, window.innerWidth - PLUS), bottom - PLUS, PLUS, PLUS)
}

function planFor(end: ListEnd): EndPlan[] {
  const where = containerInsertion(end.container, end.blocks.length)
  if (where === null) return []
  const room = nextTop(end) - end.bottom
  const compact = room < ROOM
  const box = compact ? compactBox(end) : rounded(end.left, end.bottom, end.right - end.left, Math.min(LINE, room))
  return [{ ...box, compact, field: where.field, at: where.path }]
}

/** Every empty list's end, and the end of the innermost list the pointer is at. */
export function planEnds(pointer: Point | null | undefined, containers: Element[] = [...document.querySelectorAll(BLOCKS_SELECTOR)]): EndPlan[] {
  const lists = containers.map(endOf)
  // Document order puts a nested list after the one around it, so the last match is the innermost.
  const pointed = !pointer ? undefined : lists.filter((end) => isAt(end, pointer)).pop()
  return lists.filter((end) => end.blocks.length === 0 || end === pointed).flatMap(planFor)
}
