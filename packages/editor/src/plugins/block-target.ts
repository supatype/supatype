import { useCallback } from "react"
import { $getSelection, $isNodeSelection, type LexicalNode, type NodeKey } from "lexical"
import { $isHorizontalRuleNode } from "@lexical/react/LexicalHorizontalRuleNode"
import { $isTableNode } from "@lexical/table"
import { $blockKindOf, $selectedRootBlock } from "../block-actions.js"
import { blockCardText, type PreviewLocale } from "../block-preview.js"
import type { EditorBlockType } from "../block-types.js"
import { BLOCK_KIND_COMMANDS, DIVIDER_COMMAND, EMBED_COMMAND, IMAGE_COMMAND, TABLE_COMMAND, type EditorCommand } from "../commands.js"
import { $isEmbedNode } from "../nodes/EmbedNode.js"
import { $isImageNode } from "../nodes/ImageNode.js"
import { $isSupatypeBlockNode } from "../nodes/SupatypeBlockNode.js"
import { useBlockConfig } from "../block-config.js"
import { useSelectionValue } from "./caret.js"

/** The top-level block that holds the caret or is the selected node, and what to call it. */
export interface BlockTarget {
  key: NodeKey
  label: string
  glyph: string
  /** The kind's icon name when it names one; drawn by the `BlockIcon` part. */
  icon: string | undefined
  /** The key of the turn-into command for this kind, or null when the block cannot be turned into another. */
  kind: string | null
  /** True when the block is the selected node, rather than holding the caret. */
  nodeSelected: boolean
  canMoveUp: boolean
  canMoveDown: boolean
}

type Naming = Pick<BlockTarget, "label" | "glyph" | "icon">

const named = (command: EditorCommand): Naming => ({ label: command.label, glyph: command.glyph, icon: undefined })

/** What a block that is not a text kind is called: a table, an image, a divider, or a host's block. */
function $otherNaming(node: LexicalNode, types: readonly EditorBlockType[], locale: PreviewLocale): Naming {
  if ($isSupatypeBlockNode(node)) {
    const text = blockCardText(node.getBlock(), types, locale)
    return { label: text.label, glyph: text.glyph, icon: text.icon }
  }
  if ($isTableNode(node)) return named(TABLE_COMMAND)
  if ($isImageNode(node)) return named(IMAGE_COMMAND)
  if ($isEmbedNode(node)) return named(EMBED_COMMAND)
  if ($isHorizontalRuleNode(node)) return named(DIVIDER_COMMAND)
  return { label: "Block", glyph: "¶", icon: undefined }
}

/** The target for the block the selection is in, or null with no selection. */
function $blockTarget(types: readonly EditorBlockType[], locale: PreviewLocale): BlockTarget | null {
  const node = $selectedRootBlock()
  if (node === null) return null
  const kind = $blockKindOf(node)
  const command = kind === null ? undefined : BLOCK_KIND_COMMANDS.find((candidate) => candidate.key === kind)
  return {
    key: node.getKey(),
    ...(command !== undefined ? named(command) : $otherNaming(node, types, locale)),
    kind,
    nodeSelected: $isNodeSelection($getSelection()),
    canMoveUp: node.getPreviousSibling() !== null,
    canMoveDown: node.getNextSibling() !== null,
  }
}

function sameTarget(a: BlockTarget | null, b: BlockTarget | null): boolean {
  if (a === null || b === null) return a === b
  return a.key === b.key && a.label === b.label && a.glyph === b.glyph && a.icon === b.icon && a.kind === b.kind
    && a.nodeSelected === b.nodeSelected && a.canMoveUp === b.canMoveUp && a.canMoveDown === b.canMoveDown
}

/** The top-level block the caret or the selected node is in, kept up to date as the editor changes. */
export function useBlockTarget(): BlockTarget | null {
  const { blockTypes, locale } = useBlockConfig()
  const read = useCallback(() => $blockTarget(blockTypes, locale), [blockTypes, locale])
  return useSelectionValue(read, sameTarget)
}
