import React, { createContext, useContext, useEffect, useMemo, useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { COMMAND_PRIORITY_EDITOR, type NodeKey } from "lexical"
import { OPEN_BLOCK_POPOVER_COMMAND } from "./dialog-commands.js"
import type { EditorBlockType, RenderBlockFields } from "./block-types.js"
import type { PreviewLocale } from "./block-preview.js"

/** What the block nodes need from the host: the kinds on offer, the fields form, and which card has its popover open. */
export interface BlockConfig {
  blockTypes: readonly EditorBlockType[]
  renderBlockFields: RenderBlockFields | undefined
  locale: PreviewLocale
  openKey: NodeKey | null
  setOpenKey: (key: NodeKey | null) => void
}

const NO_TYPES: readonly EditorBlockType[] = []
const NOOP = (): void => undefined
const DEFAULT_CONFIG: BlockConfig = { blockTypes: NO_TYPES, renderBlockFields: undefined, locale: {}, openKey: null, setOpenKey: NOOP }

const BlockConfigContext = createContext<BlockConfig>(DEFAULT_CONFIG)

/** The block settings of the editor above this point. */
export function useBlockConfig(): BlockConfig {
  return useContext(BlockConfigContext)
}

/** What a host passes the editor for blocks. */
export interface BlockSettings {
  blockTypes: readonly EditorBlockType[] | undefined
  renderBlockFields: RenderBlockFields | undefined
  locale: string | undefined
  defaultLocale: string | undefined
}

/**
 * Supplies the block settings to every block card, and opens a card's popover when
 * `OPEN_BLOCK_POPOVER_COMMAND` names its node, as inserting a block from the slash menu does.
 */
export function BlockConfigProvider({ settings: { blockTypes, renderBlockFields, locale, defaultLocale }, children }: {
  settings: BlockSettings
  children: React.ReactNode
}): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const [openKey, setOpenKey] = useState<NodeKey | null>(null)
  useEffect(() => editor.registerCommand(OPEN_BLOCK_POPOVER_COMMAND, (key) => { setOpenKey(key); return true }, COMMAND_PRIORITY_EDITOR), [editor])
  const value = useMemo<BlockConfig>(
    () => ({ blockTypes: blockTypes ?? NO_TYPES, renderBlockFields, locale: { current: locale, default: defaultLocale }, openKey, setOpenKey }),
    [blockTypes, renderBlockFields, locale, defaultLocale, openKey],
  )
  return <BlockConfigContext.Provider value={value}>{children}</BlockConfigContext.Provider>
}
