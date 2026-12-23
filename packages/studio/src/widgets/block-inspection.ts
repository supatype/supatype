import React, { useContext, useEffect, useId, useRef } from "react"
import { useBlockInspector, useHasBlockInspector, type BlockInspector } from "../components/block-inspector.js"
import { blockTypeNamed } from "../lib/block-ops.js"
import { BlockFields, type BlockEditor } from "./BlocksWidget.js"
import { BlockPathContext } from "./block-depth.js"
import type { BodyContext } from "./BlockBody.js"

/** What the effects read at the moment they run, rather than as of the render that scheduled them. */
interface Live {
  inspector: BlockInspector
  editor: BlockEditor
  field: BodyContext
}

/** The selected block as the sidebar lists it: which, and what to call it. */
interface Selection {
  listId: string
  index: number
  label: string
  icon: string | undefined
  description: string | undefined
  /** What the list sits in, outermost first, without the block itself. */
  within: readonly string[]
}

/** Tells the sidebar which block is selected, and how to draw its fields. Runs again when the value changes so the sidebar redraws. */
function publish(selection: Selection, live: React.RefObject<Live>): void {
  const { listId, index, label, icon, description, within } = selection
  live.current.inspector.inspect({
    id: `${listId}/${index}`,
    label,
    ...(icon !== undefined && { icon }),
    ...(description !== undefined && { description }),
    path: [...within, label],
    depth: live.current.editor.depth,
    fields: () => React.createElement(BlockFields, { index, editor: live.current.editor, field: live.current.field, inPlace: true }),
    onClose: () => { live.current.editor.setExpandedIndex(null) },
  })
}

/** The open block of a list and what to call it in the sidebar. */
function selectedBlock(editor: BlockEditor): { index: number | null; label: string | undefined; icon: string | undefined; description: string | undefined } {
  const index = editor.expandedIndex
  const block = index === null ? undefined : editor.blocks[index]
  const blockType = blockTypeNamed(editor.blockTypes, block?.type)
  return { index, label: blockType?.label ?? block?.type, icon: blockType?.icon, description: blockType?.description }
}

/** Keeps this list's own selection cleared when the sidebar stops showing it (closed, or another list took it). */
function useDeselectWhenReplaced(sidebar: boolean, published: React.RefObject<string | null>, live: React.RefObject<Live>): void {
  const inspected = useBlockInspector().inspected
  useEffect(() => {
    // Whatever the sidebar shows now is not what this list sent: it was closed, or another list took it.
    if (sidebar && published.current !== null && inspected?.id !== published.current) live.current.editor.setExpandedIndex(null)
  }, [sidebar, inspected, published, live])
}

/** Empties the sidebar when this list's block goes away, but only when the sidebar was showing it. */
function useRetractOnDeselect(active: boolean, listId: string, published: React.RefObject<string | null>, live: React.RefObject<Live>): void {
  useEffect(() => {
    if (!active) return
    return () => {
      published.current = null
      if (live.current.inspector.inspected?.id.startsWith(`${listId}/`) === true) live.current.inspector.inspect(null)
    }
  }, [active, listId, published, live])
}

/**
 * Sends the selected block of a list to the record sidebar, as Gutenberg's Block tab does, and keeps
 * the two in step: the sidebar's close deselects the block, another list's selection deselects this
 * one, and a block deselected here leaves the sidebar empty only when the sidebar was showing it.
 * Does nothing with no record editor above, and says so by returning false: the caller then shows
 * the selected block's fields inline instead.
 */
export function useBlockInspection(list: { editor: BlockEditor; field: BodyContext; value: unknown }): boolean {
  const { editor, field, value } = list
  const inspector = useBlockInspector()
  const sidebar = useHasBlockInspector()
  const listId = useId()
  const live = useRef<Live>({ inspector, editor, field })
  const published = useRef<string | null>(null)
  const within = useContext(BlockPathContext)
  const { index, label, icon, description } = selectedBlock(editor)

  useEffect(() => { live.current = { inspector, editor, field } })
  useEffect(() => {
    if (!sidebar || index === null || label === undefined) return
    published.current = `${listId}/${index}`
    publish({ listId, index, label, icon, description, within }, live)
  }, [sidebar, listId, index, label, icon, description, within, value, field.currentLocale, field.readOnly])
  useDeselectWhenReplaced(sidebar, published, live)
  useRetractOnDeselect(sidebar && label !== undefined, listId, published, live)
  return sidebar
}
