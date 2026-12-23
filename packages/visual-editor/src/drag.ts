import { siblingPath, type BlockPath } from "@supatype/client/bindings"
import { blockLabel, blockLocation, blocksOf, rectOf, BLOCKS_SELECTOR, type BlockLocation } from "./markers.js"
import { boxOf, type Box, type DragView } from "./overlay-plan.js"

/** How far outside its container the pointer may wander and still drop the block there. */
const REACH = 48
/** Within this many pixels of the top or bottom of the window, the page scrolls while a block is dragged. */
const EDGE = 48
/** Pixels the page scrolls each frame while the pointer is near an edge. */
const STEP = 12
/** The pointer has to travel this far before a press becomes a drag, so a click on the handle moves nothing. */
const THRESHOLD = 4

export interface Point {
  x: number
  y: number
}

/** Where a dragged block would land: its new path, and the line that shows the gap it would go into. */
export interface Drop {
  to: BlockPath
  line: Box
}

function within(rect: DOMRect, at: Point): boolean {
  return at.x >= rect.left - REACH && at.x <= rect.right + REACH && at.y >= rect.top - REACH && at.y <= rect.bottom + REACH
}

/** True when the blocks sit side by side, so the drop follows the pointer across rather than down. */
function sideBySide(rects: readonly DOMRect[]): boolean {
  return rects.some((rect, index) => {
    const next = rects[index + 1]
    return next !== undefined && next.top < rect.bottom && next.left >= rect.right - 1
  })
}

/** True when the pointer is past `rect`, so a block dropped there goes after it. */
function isPast(rect: DOMRect, at: Point, across: boolean): boolean {
  if (!across) return at.y > rect.top + rect.height / 2
  return at.y > rect.bottom || (at.y >= rect.top && at.x > rect.left + rect.width / 2)
}

function rounded(left: number, top: number, width: number, height: number): Box {
  return { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) }
}

/** A flat line in the gap between `before` and `after`, for blocks stacked down the page. */
function lineDown(before: DOMRect | undefined, after: DOMRect | undefined): Box | null {
  const edge = after ?? before
  if (edge === undefined) return null
  const y = after === undefined ? edge.bottom : before === undefined ? edge.top : (before.bottom + after.top) / 2
  return rounded(edge.left, y - 2, edge.width, 4)
}

/** An upright line in the gap between `before` and `after`, for blocks laid out in a row. */
function lineAcross(before: DOMRect | undefined, after: DOMRect | undefined): Box | null {
  const edge = after ?? before
  if (edge === undefined) return null
  const sameRow = before !== undefined && after !== undefined && after.top < before.bottom
  const x = after === undefined ? edge.right : sameRow ? (before.right + after.left) / 2 : after.left
  return rounded(x - 2, edge.top, 4, edge.height)
}

/** Where `source` would land with the pointer at `at`: null when that changes nothing or the pointer has left its container. */
export function dropAt(source: Element, at: Point): Drop | null {
  const where = blockLocation(source)
  const container = source.parentElement?.closest(BLOCKS_SELECTOR) ?? null
  if (where === null || container === null || !within(rectOf(container), at)) return null
  const rects = blocksOf(container).map(rectOf)
  const across = sideBySide(rects)
  const slot = rects.filter((rect) => isPast(rect, at, across)).length
  const from = where.path[where.path.length - 1]?.index ?? 0
  const to = slot > from ? slot - 1 : slot
  const line = across ? lineAcross(rects[slot - 1], rects[slot]) : lineDown(rects[slot - 1], rects[slot])
  return to === from || line === null ? null : { to: siblingPath(where.path, to), line }
}

/** How far to scroll this frame for a pointer at `y`: up near the top of the window, down near the bottom. */
function edgeStep(y: number): number {
  if (y < EDGE) return -STEP
  return y > window.innerHeight - EDGE ? STEP : 0
}

/** What a drag needs from the editor: a way to draw it, to report the move, and to hear that it is over. */
export interface DragHost {
  draw(view: DragView | null): void
  move(field: string, from: BlockPath, to: BlockPath): void
  done(): void
}

/** One drag of one block, from the press on its handle: follows the pointer, scrolls near the edges, and moves the block where it is let go. */
export class DragSession {
  private at: Point
  private dragging = false
  private frame = 0

  constructor(
    private readonly source: Element,
    private readonly where: BlockLocation,
    private readonly start: Point,
    private readonly host: DragHost,
  ) {
    this.at = start
    document.addEventListener("pointermove", this.onMove)
    document.addEventListener("pointerup", this.onUp)
    document.addEventListener("pointercancel", this.cancel)
    document.addEventListener("keydown", this.onKey)
  }

  /** End the drag without moving anything. */
  readonly cancel = (): void => this.finish(false)

  private readonly onMove = (event: PointerEvent): void => {
    this.at = { x: event.clientX, y: event.clientY }
    if (!this.dragging && Math.hypot(this.at.x - this.start.x, this.at.y - this.start.y) < THRESHOLD) return
    this.dragging = true
    if (this.frame === 0) this.frame = requestAnimationFrame(this.tick)
  }

  private readonly onUp = (event: PointerEvent): void => {
    this.at = { x: event.clientX, y: event.clientY }
    this.finish(true)
  }

  private readonly onKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") this.finish(false)
  }

  /** One frame of the drag: scroll if the pointer is at an edge, then draw. Keeps going while it is still scrolling. */
  private readonly tick = (): void => {
    this.frame = 0
    const step = edgeStep(this.at.y)
    if (step !== 0) window.scrollBy(0, step)
    const drop = dropAt(this.source, this.at)
    const label = blockLabel(this.source, this.where)
    this.host.draw({ label, x: this.at.x, y: this.at.y, source: boxOf(this.source), line: drop?.line ?? null })
    if (step !== 0) this.frame = requestAnimationFrame(this.tick)
  }

  private finish(commit: boolean): void {
    document.removeEventListener("pointermove", this.onMove)
    document.removeEventListener("pointerup", this.onUp)
    document.removeEventListener("pointercancel", this.cancel)
    document.removeEventListener("keydown", this.onKey)
    cancelAnimationFrame(this.frame)
    const drop = commit && this.dragging ? dropAt(this.source, this.at) : null
    this.host.draw(null)
    if (drop !== null) this.host.move(this.where.field, this.where.path, drop.to)
    this.host.done()
  }
}
