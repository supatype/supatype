import React, { createContext, useContext, useMemo, useState } from "react"

/**
 * The block whose fields the record sidebar shows, as Gutenberg's Block tab does. Whoever selects a
 * block supplies its fields form: a block list, a rich text document or the canvas.
 */
export interface InspectedBlock {
  /** Stable for as long as the same block stays selected, so the sidebar keeps its state. */
  id: string
  label: string
  icon?: string
  /** One line saying what the block is for, when its type has one. */
  description?: string
  /** What the block sits in, outermost first, ending with the block's own name: "Article", "Callout". The page itself is not in it. */
  path?: readonly string[]
  /** The record field holding the block and the block type's name, as the host's assistant is told. */
  source?: { field: string; type: string }
  /** How many levels deep the block sits: 1 for a block in a top-level list. */
  depth: number
  /** Draws the block's fields, each edited in the language being edited. */
  fields: () => React.ReactNode
  /** Called when the sidebar closes the block, so whoever selected it can let go of the selection too. */
  onClose?: () => void
}

/** The block being inspected, and how a block asks to be, or stops being, the one shown. */
export interface BlockInspector {
  inspected: InspectedBlock | null
  inspect: (block: InspectedBlock | null) => void
}

const NONE: BlockInspector = { inspected: null, inspect: () => undefined }

const BlockInspectorContext = createContext<BlockInspector>(NONE)

/**
 * The inspector of the record editor above this point. Outside one, nothing is ever inspected and
 * `inspect` does nothing, so a block list drawn elsewhere keeps working with its fields inline.
 */
export function useBlockInspector(): BlockInspector {
  return useContext(BlockInspectorContext)
}

/** True when a record editor above this point shows inspected blocks in its sidebar. */
export function useHasBlockInspector(): boolean {
  return useContext(BlockInspectorContext) !== NONE
}

/** Holds the inspected block for one record editor. */
export function BlockInspectorProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [inspected, inspect] = useState<InspectedBlock | null>(null)
  const value = useMemo<BlockInspector>(() => ({ inspected, inspect }), [inspected])
  return <BlockInspectorContext.Provider value={value}>{children}</BlockInspectorContext.Provider>
}
