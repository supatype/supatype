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
  /** The pointer or the caret is in rich text, which draws its own chrome: no outline here. */
  quiet: boolean
  /** The block under the pointer, rich text or not: the add points either side of it show. */
  pointed: Element | null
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
  /** Which edge of the block the point sits on: its button hangs above a top edge and below a bottom one. */
  after: boolean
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

/** The two "Add block" points either side of `block` in its container: before it, and after it. None for a block in no marked container. */
function addsFor(block: Element): AddPlan[] {
  const container = block.parentElement?.closest(BLOCKS_SELECTOR) ?? null
  if (container === null) return []
  const blocks = blocksOf(container)
  const index = blocks.indexOf(block)
  if (index < 0) return []
  const box = boxOf(block)
  return [false, true].flatMap((after) => {
    const where = containerInsertion(container, after ? index + 1 : index)
    if (where === null) return []
    return [{ x: box.left + box.width / 2, y: after ? box.top + box.height : box.top, after, field: where.field, at: where.path }]
  })
}

/**
 * The text field to outline: the one under the pointer, else the one being typed in, unless the
 * pointer has moved to a block that does not hold it.
 */
function textTarget({ hovered, hoveredText, focusedText }: OverlayView): Element | null {
  if (hoveredText !== null) return hoveredText
  if (focusedText === null) return null
  return hovered === null || hovered.contains(focusedText) ? focusedText : null
}

/**
 * The one outline: the innermost thing pointed at or typed in, never a field and its block together.
 * A field, else the hovered block, else the selected one.
 */
function outlineFor(view: OverlayView): Pick<OverlayPlan, "outlines" | "texts"> {
  if (view.quiet) return { outlines: [], texts: [] }
  const text = textTarget(view)
  if (text !== null) return { outlines: [], texts: [{ box: boxOf(text), focused: text === view.focusedText }] }
  const block = view.hovered ?? view.selected
  return { outlines: block === null ? [] : [{ box: boxOf(block), selected: block === view.selected }], texts: [] }
}

/** The chrome for `view`: one outline, a name tag on the selected block, a toolbar for the hovered one (else the selected), and add points only beside the block under the pointer. */
export function planOverlay(view: OverlayView): OverlayPlan {
  const { selected, hovered, pointed } = view
  const active = hovered ?? selected
  return {
    ...outlineFor(view),
    bar: active === null ? null : barFor(active),
    tag: selected === null ? null : tagFor(selected),
    adds: pointed === null ? [] : addsFor(pointed),
  }
}
