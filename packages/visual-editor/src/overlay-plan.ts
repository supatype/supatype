import { lastIndex, type BlockPath } from "@supatype/client/bindings"
import { blockLabel, blockLocation, blocksOf, containerInsertion, rectOf, BLOCKS_SELECTOR } from "./markers.js"

/** A rectangle in viewport pixels. */
export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/**
 * What the editor is pointing at: the block clicked, the block under the pointer, and the one the
 * toolbar belongs to; and the text field under the pointer and the one being typed in.
 */
export interface OverlayView {
  selected: Element | null
  hovered: Element | null
  hoveredText: Element | null
  focusedText: Element | null
}

export interface BarPlan {
  box: Box
  field: string
  path: BlockPath
  label: string
  canUp: boolean
  canDown: boolean
}

/** The name tag on the block being edited, pinned to its top right corner. */
export interface TagPlan {
  right: number
  top: number
  label: string
}

export interface AddPlan {
  x: number
  y: number
  field: string
  at: BlockPath
}

/** Everything the overlay will draw, as plain data so an unchanged frame is recognised and not redrawn. */
export interface OverlayPlan {
  outlines: { box: Box; selected: boolean }[]
  /** Text fields to outline: faintly when hovered, firmly when focused. Nothing at rest. */
  texts: { box: Box; focused: boolean }[]
  bar: BarPlan | null
  tag: TagPlan | null
  adds: AddPlan[]
}

/** A block being dragged: its name on a card at the pointer, where it came from, and the gap it would drop into. */
export interface DragView {
  label: string
  x: number
  y: number
  source: Box
  line: Box | null
}

export function boxOf(element: Element): Box {
  const { left, top, width, height } = rectOf(element)
  return { left: Math.round(left), top: Math.round(top), width: Math.round(width), height: Math.round(height) }
}

function barFor(block: Element): BarPlan | null {
  const where = blockLocation(block)
  if (where === null) return null
  const container = block.parentElement?.closest(BLOCKS_SELECTOR) ?? null
  const siblings = container === null ? [block] : blocksOf(container)
  const index = lastIndex(where.path)
  return {
    box: boxOf(block),
    field: where.field,
    path: where.path,
    label: blockLabel(block, where),
    canUp: index > 0,
    canDown: index < siblings.length - 1,
  }
}

function tagFor(block: Element): TagPlan | null {
  const where = blockLocation(block)
  if (where === null) return null
  const box = boxOf(block)
  return { right: box.left + box.width, top: box.top, label: `Editing: ${blockLabel(block, where)}` }
}

/** One "Add block" per gap in `container`: before each block, and after the last. */
function addsFor(container: Element): AddPlan[] {
  const blocks = blocksOf(container)
  const gaps = blocks.map((block, index) => ({ index, box: boxOf(block), after: false }))
  const last = blocks[blocks.length - 1]
  if (last !== undefined) gaps.push({ index: blocks.length, box: boxOf(last), after: true })
  return gaps.flatMap(({ index, box, after }) => {
    const where = containerInsertion(container, index)
    if (where === null) return []
    return [{ x: box.left + box.width / 2, y: after ? box.top + box.height : box.top, field: where.field, at: where.path }]
  })
}

/** The outline for the text field being typed in, else the one under the pointer. */
function textsFor(hovered: Element | null, focused: Element | null): OverlayPlan["texts"] {
  if (focused !== null) return [{ box: boxOf(focused), focused: true }]
  return hovered === null ? [] : [{ box: boxOf(hovered), focused: false }]
}

/** The chrome for `view`: outlines for the selected and hovered blocks, a name tag on the selected one, a toolbar for the hovered one (else the selected), and the add points of its container. */
export function planOverlay({ selected, hovered, hoveredText, focusedText }: OverlayView): OverlayPlan {
  const active = hovered ?? selected
  const outlines = [
    ...(selected !== null ? [{ box: boxOf(selected), selected: true }] : []),
    ...(hovered !== null && hovered !== selected ? [{ box: boxOf(hovered), selected: false }] : []),
  ]
  const container = active?.parentElement?.closest(BLOCKS_SELECTOR) ?? null
  return {
    outlines,
    texts: textsFor(hoveredText, focusedText),
    bar: active === null ? null : barFor(active),
    tag: selected === null ? null : tagFor(selected),
    adds: container === null ? [] : addsFor(container),
  }
}
