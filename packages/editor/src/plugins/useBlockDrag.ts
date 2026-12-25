import type React from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { $getNodeByKey, $getRoot, type LexicalEditor, type NodeKey } from "lexical"
import { $moveBlockTo } from "../block-actions.js"

/** The data type the dragged block's key travels under. */
export const BLOCK_DRAG_TYPE = "application/x-supatype-block"

/** The line shown where a dragged block would land, on the window. */
export interface DropLine {
  top: number
  left: number
  width: number
}

/** Where a drop at height `y` puts the block: its position among the blocks, and the line that shows it. */
interface DropPoint {
  index: number
  line: DropLine
}

/** Where a block dropped at height `y` lands: before the first block whose middle is below `y`, else last. */
function dropPoint(editor: LexicalEditor, y: number): DropPoint | null {
  const root = editor.getRootElement()
  if (root === null) return null
  const keys = editor.getEditorState().read(() => $getRoot().getChildrenKeys())
  const boxes = keys.flatMap((key) => editor.getElementByKey(key)?.getBoundingClientRect() ?? [])
  if (boxes.length === 0) return null
  const index = boxes.findIndex((box) => y < (box.top + box.bottom) / 2)
  const at = index === -1 ? boxes.length : index
  const above = boxes[at - 1]
  const below = boxes[at]
  const top = above !== undefined && below !== undefined ? (above.bottom + below.top) / 2 : (below?.top ?? above?.bottom ?? 0)
  const { left, width } = root.getBoundingClientRect()
  return { index: at, line: { top, left, width } }
}

/** True when the pointer is over `element`. */
function over(element: HTMLElement, event: DragEvent): boolean {
  const box = element.getBoundingClientRect()
  return event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom
}

/** What a block drag gives the toolbar's grip, and the drop line to draw. */
export interface BlockDrag {
  /** True from the grip's drag start until the drag ends. */
  dragging: boolean
  line: DropLine | null
  start: (event: React.DragEvent<HTMLElement>, key: NodeKey) => void
  end: () => void
}

interface DragSession {
  key: React.RefObject<NodeKey | null>
  setLine: (line: DropLine | null) => void
  end: () => void
}

/** Shows the line while a block of ours is dragged over the editor, and allows dropping it. */
function overHandler(editor: LexicalEditor, { key, setLine }: DragSession): (event: DragEvent) => void {
  return (event) => {
    if (key.current === null) return
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = "move"
    setLine(dropPoint(editor, event.clientY)?.line ?? null)
  }
}

/** Moves the dragged block to where it was dropped, as one edit, and puts focus back in the text. */
function dropHandler(editor: LexicalEditor, { key, end }: DragSession): (event: DragEvent) => void {
  return (event) => {
    const dragged = key.current
    if (dragged === null) return
    event.preventDefault()
    event.stopPropagation()
    const point = dropPoint(editor, event.clientY)
    end()
    if (point !== null) editor.update(() => { const node = $getNodeByKey(dragged); if (node !== null) $moveBlockTo(node, point.index) })
    editor.focus()
  }
}

/**
 * Takes the dragover, dragleave and drop of a block drag on `anchor`. They are taken before the
 * editor sees them, so its own drop handling never gets a block that is being moved.
 */
function useDropTarget(anchor: HTMLElement, session: DragSession): void {
  const [editor] = useLexicalComposerContext()
  useEffect(() => {
    const onOver = overHandler(editor, session)
    const onDrop = dropHandler(editor, session)
    const onLeave = (event: DragEvent): void => { if (!over(anchor, event)) session.setLine(null) }
    anchor.addEventListener("dragover", onOver, true)
    anchor.addEventListener("dragleave", onLeave, true)
    anchor.addEventListener("drop", onDrop, true)
    return () => {
      anchor.removeEventListener("dragover", onOver, true)
      anchor.removeEventListener("dragleave", onLeave, true)
      anchor.removeEventListener("drop", onDrop, true)
    }
  }, [anchor, editor, session])
}

/** Cancels the drag when Escape is pressed while one is under way. */
function useCancelOnEscape(dragging: boolean, end: () => void): void {
  useEffect(() => {
    if (!dragging) return undefined
    const onKey = (event: KeyboardEvent): void => { if (event.key === "Escape") end() }
    document.addEventListener("keydown", onKey)
    return () => { document.removeEventListener("keydown", onKey) }
  }, [dragging, end])
}

/**
 * Moving a top-level block by dragging its grip. Native drag and drop: the grip starts it and carries
 * the block's key, a line shows where it would land while it is over the editor, and dropping moves
 * it there in one edit. Escape, or letting go outside the editor, changes nothing.
 */
export function useBlockDrag(anchor: HTMLElement): BlockDrag {
  const [editor] = useLexicalComposerContext()
  const key = useRef<NodeKey | null>(null)
  const [dragging, setDragging] = useState(false)
  const [line, setLine] = useState<DropLine | null>(null)
  const end = useCallback(() => { key.current = null; setDragging(false); setLine(null) }, [])
  const start = useCallback((event: React.DragEvent<HTMLElement>, dragged: NodeKey) => {
    const transfer = event.dataTransfer
    transfer.setData(BLOCK_DRAG_TYPE, dragged)
    transfer.effectAllowed = "move"
    const element = editor.getElementByKey(dragged)
    if (element !== null && typeof transfer.setDragImage === "function") transfer.setDragImage(element, 0, 0)
    key.current = dragged
    setDragging(true)
  }, [editor])
  const session = useMemo(() => ({ key, setLine, end }), [key, end])
  useDropTarget(anchor, session)
  useCancelOnEscape(dragging, end)
  return { dragging, line, start, end }
}
