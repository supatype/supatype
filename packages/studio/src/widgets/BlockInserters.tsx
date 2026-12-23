import React, { useState } from "react"
import { Button, IconButton } from "../components/ui.js"
import { IconPlus } from "../components/icons.js"
import type { BlockList } from "./block-list.js"
import { BlockPicker } from "./BlockPicker.js"

/** The line a dragged block would land on. */
function DropLine({ className = "top-1/2 -translate-y-1/2" }: { className?: string }): React.ReactElement {
  return <div data-drop-line className={`absolute inset-x-0 h-0.5 rounded bg-primary ${className}`} />
}

/** The block picker for gap `at` of the list: a picked type or pattern goes in there, and the picker closes. */
function InsertPicker({ list, at, onClose }: { list: BlockList; at: number; onClose: () => void }): React.ReactElement {
  const { editor } = list
  return (
    <BlockPicker
      blockTypes={editor.blockTypes}
      patterns={{ available: editor.patterns, onPick: (pattern) => { editor.insertPattern(pattern, at); onClose() } }}
      onPick={(name) => { editor.insert(name, at); onClose() }}
      onClose={onClose}
    />
  )
}

/**
 * The gap above the block at `at`: a thin line with a round plus that shows on hover or focus, and
 * opens the block picker to insert a block there. It is also where a dragged block shows its drop line.
 */
export function BlockInserter({ at, list }: { at: number; list: BlockList }): React.ReactElement {
  const [open, setOpen] = useState(false)
  return (
    <div data-block-inserter className="group/insert relative h-4">
      {list.drag.slot === at && <DropLine />}
      <div className="absolute inset-x-0 top-1/2 h-px bg-primary opacity-0 transition-opacity group-hover/insert:opacity-100" />
      <IconButton
        label={`Insert block at position ${at + 1}`}
        variant="primary"
        className="absolute left-1/2 top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full p-0 opacity-0 transition-opacity focus-visible:opacity-100 group-hover/insert:opacity-100"
        onClick={() => { setOpen(true) }}
      >
        <IconPlus size={12} />
      </IconButton>
      {open && <InsertPicker list={list} at={at} onClose={() => { setOpen(false) }} />}
    </div>
  )
}

/** "+ Add block" under the last block, which opens the block picker to add one at the end. */
export function BlockAppender({ list, count }: { list: BlockList; count: React.ReactNode }): React.ReactElement {
  const [open, setOpen] = useState(false)
  const at = list.editor.blocks.length
  return (
    <div className="relative mt-2 flex items-center justify-between gap-2">
      {list.drag.slot === at && <DropLine className="-top-1" />}
      <Button type="button" size="md" onClick={() => { setOpen(true) }}>
        + Add block
      </Button>
      {count}
      {open && <InsertPicker list={list} at={at} onClose={() => { setOpen(false) }} />}
    </div>
  )
}
