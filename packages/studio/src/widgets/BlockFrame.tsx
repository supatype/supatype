import React, { useContext, useState } from "react"
import { blockTypeNamed } from "../lib/block-ops.js"
import { IconArrowDown, IconArrowUp, IconCopy, IconGrip, IconTrash } from "../components/icons.js"
import { Badge, IconButton } from "../components/ui.js"
import { cn } from "../lib/utils.js"
import { BlockDepthContext, BlockPathContext, ParentSelectedContext } from "./block-depth.js"
import { BlockBody } from "./BlockBody.js"
import { useStablePath } from "./block-path.js"
import type { BlockList } from "./block-list.js"
import { BlockIcon } from "./BlockPicker.js"
import { BlockFields, type BlockEditor } from "./BlocksWidget.js"

/** "Level 2", beside a block that sits in a list nested inside another block's; nothing at the top level. */
export function LevelBadge({ depth, className }: { depth: number; className?: string }): React.ReactElement | null {
  if (depth <= 1) return null
  return <Badge data-block-depth variant="outline" className={cn("shrink-0 font-normal", className)}>Level {depth}</Badge>
}

function BlockButton({ name, children, danger = false, ...props }: {
  name: string
  children: React.ReactNode
  danger?: boolean
} & Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "disabled">): React.ReactElement {
  return (
    <IconButton label={name} {...(danger && { className: "hover:text-destructive-text" })} {...props}>
      {children}
    </IconButton>
  )
}

/** Move up, Move down, Duplicate and Delete for the block at `index`, each named for a screen reader. */
function BlockActions({ index, label, editor }: { index: number; label: string; editor: BlockEditor }): React.ReactElement {
  return (
    <>
      <BlockButton name={`Move ${label} up`} onClick={() => { editor.move(index, -1) }} disabled={index === 0}><IconArrowUp /></BlockButton>
      <BlockButton name={`Move ${label} down`} onClick={() => { editor.move(index, 1) }} disabled={index === editor.blocks.length - 1}><IconArrowDown /></BlockButton>
      <BlockButton name={`Duplicate ${label}`} onClick={() => { editor.duplicate(index) }}><IconCopy size={14} /></BlockButton>
      <BlockButton name={`Delete ${label}`} onClick={() => { editor.remove(index) }} danger><IconTrash /></BlockButton>
    </>
  )
}

/**
 * The toolbar on the top edge of the selected block: its type, a grip to drag it by, and its four
 * actions, each named for a screen reader. A click on it is not a click on the block, which would
 * select the block again after Delete had removed it.
 */
function BlockToolbar({ index, list }: { index: number; list: BlockList }): React.ReactElement | null {
  const { editor } = list
  const block = editor.blocks[index]
  const blockType = blockTypeNamed(editor.blockTypes, block?.type)
  if (block === undefined) return null
  const label = blockType?.label ?? block.type
  return (
    <div
      data-block-toolbar
      role="toolbar"
      aria-label={`${label} tools`}
      className="absolute -top-4 left-2 z-10 flex items-center gap-0.5 rounded-md border border-border bg-card px-1 shadow-sm"
      onClick={(e) => { e.stopPropagation() }}
    >
      <span data-block-type className="inline-flex items-center gap-1.5 px-1.5 text-xs font-medium text-foreground">
        <BlockIcon name={blockType?.icon} label={blockType?.label} size={14} />
        {label}
      </span>
      <LevelBadge depth={editor.depth} />
      <span data-block-grip title={`Drag ${label}`} style={{ cursor: "grab" }} className="inline-flex h-7 w-6 items-center justify-center text-muted-foreground hover:text-foreground" {...list.drag.grip(index)}>
        <IconGrip />
      </span>
      <BlockActions index={index} label={label} editor={editor} />
    </div>
  )
}

/** The block drawn as it reads, with the fields of its type under it when no sidebar shows them. */
function FrameContent({ index, list }: { index: number; list: BlockList }): React.ReactElement | null {
  const { editor, field } = list
  const block = editor.blocks[index]
  const blockType = blockTypeNamed(editor.blockTypes, block?.type)
  if (block === undefined) return null
  if (blockType === undefined) return <p className="text-sm text-muted-foreground">Unknown block type: {block.type}</p>
  const onField = (name: string, value: unknown): void => { editor.update(index, name, value) }
  const selected = editor.expandedIndex === index
  const path = useStablePath([...useContext(BlockPathContext), blockType.label])
  return (
    <BlockDepthContext.Provider value={editor.depth}>
      <ParentSelectedContext.Provider value={selected}>
        <BlockPathContext.Provider value={path}>
          <BlockBody source={{ blockType, block }} field={field} onField={onField} />
        </BlockPathContext.Provider>
      </ParentSelectedContext.Provider>
      {selected && list.inline && <div className="mt-3 border-t border-border"><BlockFields index={index} editor={editor} field={field} /></div>}
    </BlockDepthContext.Provider>
  )
}

/** Whether `target` is the text of a rich text editor, which draws a floating toolbar of its own while it is focused. */
function inRichText(target: EventTarget): boolean {
  return target instanceof Element && target.closest("[contenteditable='true']") !== null
}

/**
 * One block in the document: no header, just the block as it reads inside a frame that shows a faint
 * outline on hover and a primary one when selected. Clicking it, or Enter on it, selects it; the
 * innermost block takes the click, so a block inside a block selects itself and not the one around it.
 */
export function BlockFrame({ index, list }: { index: number; list: BlockList }): React.ReactElement {
  const { editor, field } = list
  const block = editor.blocks[index]
  const label = blockTypeNamed(editor.blockTypes, block?.type)?.label ?? block?.type
  const selected = editor.expandedIndex === index
  const select = (): void => { editor.setExpandedIndex(index) }
  const [typing, setTyping] = useState(false)
  return (
    <div
      data-block-frame
      data-block-label={label}
      data-selected={selected || undefined}
      tabIndex={0}
      className={cn("relative rounded-md border px-3 py-2 outline-none transition-colors", selected ? "border-primary" : "border-transparent hover:border-border")}
      onClick={(e) => { e.stopPropagation(); select(); if (!inRichText(e.target)) setTyping(false) }}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); select() } }}
      onFocus={(e) => { setTyping(inRichText(e.target)) }}
      onBlur={() => { setTyping(false) }}
      {...list.drag.frame(index)}
    >
      {selected && !field.readOnly && !typing && <BlockToolbar index={index} list={list} />}
      <FrameContent index={index} list={list} />
    </div>
  )
}
