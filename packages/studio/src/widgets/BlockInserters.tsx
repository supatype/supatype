import React, { useContext, useState } from "react"
import { Button, IconButton } from "../components/ui.js"
import { IconPlus } from "../components/icons.js"
import { ParentSelectedContext } from "./block-depth.js"
import { useOfferInserter } from "./document-inserter.js"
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

/**
 * Whether the list's appender shows. The top list always has one. A nested list has one only while
 * its parent block is selected or one of its own blocks is, or when it is empty and so has nowhere
 * else to add from.
 */
function useAppenderShown(list: BlockList): boolean {
  const parentSelected = useContext(ParentSelectedContext)
  const { depth, blocks, expandedIndex } = list.editor
  return depth <= 1 || parentSelected || blocks.length === 0 || expandedIndex !== null
}

/**
 * "Add block" after the last block, which opens the block picker to add one at the end: a quiet
 * plus and muted words, as a page's default appender is, and smaller inside a block.
 */
export function BlockAppender({ list, count }: { list: BlockList; count: React.ReactNode }): React.ReactElement {
  const [open, setOpen] = useState(false)
  const shown = useAppenderShown(list)
  const nested = list.editor.depth > 1
  useOfferInserter(nested ? null : () => { setOpen(true) })
  const at = list.editor.blocks.length
  return (
    <div data-block-appender={nested ? "nested" : "list"} className="relative mt-1 flex items-center justify-between gap-2">
      {list.drag.slot === at && <DropLine className="-top-1" />}
      {shown && (
        <Button type="button" variant="ghost" size={nested ? "xs" : "sm"} onClick={() => { setOpen(true) }}>
          <IconPlus size={nested ? 12 : 14} />
          Add block
        </Button>
      )}
      {count}
      {open && <InsertPicker list={list} at={at} onClose={() => { setOpen(false) }} />}
    </div>
  )
}
