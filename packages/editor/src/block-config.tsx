import React, { createContext, useContext, useEffect, useMemo, useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { $createNodeSelection, $getNodeByKey, $setSelection, COMMAND_PRIORITY_EDITOR, type NodeKey } from "lexical"
import { OPEN_BLOCK_POPOVER_COMMAND } from "./dialog-commands.js"
import type { EditorBlockType, OnSelectBlock, RenderBlock, RenderBlockFields } from "./block-types.js"
import type { PreviewLocale } from "./block-preview.js"

/**
 * What the block nodes need from the host: the kinds on offer, how a block's body or fields are
 * drawn, who is told which block is selected, and which card has its popover open.
 */
export interface BlockConfig {
  blockTypes: readonly EditorBlockType[]
  renderBlockFields: RenderBlockFields | undefined
  renderBlock: RenderBlock | undefined
  onSelectBlock: OnSelectBlock | undefined
  locale: PreviewLocale
  openKey: NodeKey | null
  setOpenKey: (key: NodeKey | null) => void
}

const NO_TYPES: readonly EditorBlockType[] = []
const NOOP = (): void => undefined
const DEFAULT_CONFIG: BlockConfig = {
  blockTypes: NO_TYPES,
  renderBlockFields: undefined,
  renderBlock: undefined,
  onSelectBlock: undefined,
  locale: {},
  openKey: null,
  setOpenKey: NOOP,
}

const BlockConfigContext = createContext<BlockConfig>(DEFAULT_CONFIG)

/** The block settings of the editor above this point. */
export function useBlockConfig(): BlockConfig {
  return useContext(BlockConfigContext)
}

/** What a host passes the editor for blocks. */
export interface BlockSettings {
  blockTypes: readonly EditorBlockType[] | undefined
  renderBlockFields: RenderBlockFields | undefined
  renderBlock: RenderBlock | undefined
  onSelectBlock: OnSelectBlock | undefined
  locale: string | undefined
  defaultLocale: string | undefined
}

/** Whether the fields popover is in use: only when the host gave a fields form and neither a body nor a selection callback. */
export function usesPopover({ renderBlockFields, renderBlock, onSelectBlock }: Pick<BlockConfig, "renderBlockFields" | "renderBlock" | "onSelectBlock">): boolean {
  return renderBlockFields !== undefined && renderBlock === undefined && onSelectBlock === undefined
}

/**
 * Answers `OPEN_BLOCK_POPOVER_COMMAND`, which inserting a block from the slash menu sends. With a
 * selection callback or a body the new block is made the selected node, so the host hears of it; otherwise its
 * popover opens.
 */
function useOpenRequest(selectsBlocks: boolean, setOpenKey: (key: NodeKey | null) => void): void {
  const [editor] = useLexicalComposerContext()
  useEffect(() => editor.registerCommand(OPEN_BLOCK_POPOVER_COMMAND, (key) => {
    if (!selectsBlocks) { setOpenKey(key); return true }
    if ($getNodeByKey(key) === null) return true
    const selection = $createNodeSelection()
    selection.add(key)
    $setSelection(selection)
    return true
  }, COMMAND_PRIORITY_EDITOR), [editor, selectsBlocks, setOpenKey])
}

/** Supplies the block settings to every block node, and answers the command that asks for a block's form. */
export function BlockConfigProvider({ settings, children }: {
  settings: BlockSettings
  children: React.ReactNode
}): React.ReactElement {
  const { blockTypes, renderBlockFields, renderBlock, onSelectBlock, locale, defaultLocale } = settings
  const [openKey, setOpenKey] = useState<NodeKey | null>(null)
  useOpenRequest(onSelectBlock !== undefined || renderBlock !== undefined, setOpenKey)
  const value = useMemo<BlockConfig>(
    () => ({ blockTypes: blockTypes ?? NO_TYPES, renderBlockFields, renderBlock, onSelectBlock, locale: { current: locale, default: defaultLocale }, openKey, setOpenKey }),
    [blockTypes, renderBlockFields, renderBlock, onSelectBlock, locale, defaultLocale, openKey],
  )
  return <BlockConfigContext.Provider value={value}>{children}</BlockConfigContext.Provider>
}
