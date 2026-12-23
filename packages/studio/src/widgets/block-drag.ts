import { useState } from "react"
import type React from "react"

/** A block being dragged by its grip, and the gap it would land in. */
interface Dragging {
  from: number
  slot: number
}

type SetDragging = React.Dispatch<React.SetStateAction<Dragging | null>>

/** What a block list needs to reorder by dragging: where a drop would land, and the handlers that find out. */
export interface BlockDrag {
  /** The gap a drop would land in, to draw a line at; null when nothing is dragged or a drop there changes nothing. */
  slot: number | null
  /** Props for the grip of the block at `index`: it is what starts the drag. */
  grip: (index: number) => React.HTMLAttributes<HTMLElement>
  /** Props for the frame of the block at `index`: hovering its top or bottom half picks the gap above or below it. */
  frame: (index: number) => Pick<React.HTMLAttributes<HTMLElement>, "onDragOver">
  /** Props for the list: the place a drop is accepted. */
  list: Pick<React.HTMLAttributes<HTMLElement>, "onDragOver" | "onDrop">
}

/** The gap above the block at `index` when the pointer is in its top half, the gap below it otherwise. */
function slotOf(index: number, e: React.DragEvent<HTMLElement>): number {
  const box = e.currentTarget.getBoundingClientRect()
  return e.clientY > box.top + box.height / 2 ? index + 1 : index
}

/** A drop in the gap just above or just below the dragged block leaves the order as it was, so it draws no line. */
function visibleSlot(drag: Dragging | null): number | null {
  return drag === null || drag.slot === drag.from || drag.slot === drag.from + 1 ? null : drag.slot
}

function gripProps(index: number, setDrag: SetDragging): React.HTMLAttributes<HTMLElement> {
  return {
    draggable: true,
    onDragStart: (e) => {
      e.stopPropagation()
      e.dataTransfer.effectAllowed = "move"
      e.dataTransfer.setData("text/plain", String(index))
      setDrag({ from: index, slot: index })
    },
    onDragEnd: () => { setDrag(null) },
  }
}

function frameProps(index: number, drag: { now: Dragging | null; set: SetDragging }): ReturnType<BlockDrag["frame"]> {
  return {
    onDragOver: (e) => {
      if (drag.now === null) return
      e.preventDefault()
      e.stopPropagation()
      const slot = slotOf(index, e)
      drag.set((held) => (held === null || held.slot === slot ? held : { ...held, slot }))
    },
  }
}

function listProps(drag: { now: Dragging | null; set: SetDragging }, onDrop: (from: number, slot: number) => void): BlockDrag["list"] {
  return {
    onDragOver: (e) => { if (drag.now !== null) e.preventDefault() },
    onDrop: (e) => {
      if (drag.now === null) return
      e.preventDefault()
      e.stopPropagation()
      drag.set(null)
      onDrop(drag.now.from, drag.now.slot)
    },
  }
}

/**
 * Drag to reorder with the browser's own drag and drop, started from a grip and not from the block,
 * so selecting text inside a block never starts one. A list that is not being dragged in lets every
 * event pass, so a nested list and the list around it each reorder their own blocks.
 */
export function useBlockDrag(onDrop: (from: number, slot: number) => void): BlockDrag {
  const [now, set] = useState<Dragging | null>(null)
  return {
    slot: visibleSlot(now),
    grip: (index) => gripProps(index, set),
    frame: (index) => frameProps(index, { now, set }),
    list: listProps({ now, set }, onDrop),
  }
}
