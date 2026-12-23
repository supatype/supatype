import type { SerializedLexicalNode } from "./lexical.js"

/** The `type` a block inside a rich text document is stored under. */
export const SUPATYPE_BLOCK_NODE_TYPE = "supatype-block"

/** One block entry, the shape a `Blocks<T>` column holds: its name under `type`, its fields under `data`. */
export interface BlockEntry {
  type: string
  data: Record<string, unknown>
}

/**
 * A block inside a rich text document. It wraps the same entry a `Blocks<T>` column holds, so a
 * block reads the same in a column and in a document:
 *
 * ```json
 * { "type": "supatype-block", "version": 1, "block": { "type": "hero", "data": { "heading": "Hi" } } }
 * ```
 *
 * It sits directly under `root`, like an image or an embed. `T` narrows `block` to a field's union.
 */
export interface SerializedSupatypeBlockNode<T extends BlockEntry = BlockEntry> extends SerializedLexicalNode {
  type: typeof SUPATYPE_BLOCK_NODE_TYPE
  version: 1
  block: T
}

/**
 * A rich text document whose field allows the blocks `T`: what `RichText<Hero | Quote>` stores. The
 * root's children are the usual Lexical nodes and, anywhere among them, `supatype-block` nodes
 * wrapping an entry of the field's union.
 */
export interface SerializedBlockEditorState<T extends BlockEntry = BlockEntry> {
  root: SerializedLexicalNode & { children: Array<SerializedLexicalNode | SerializedSupatypeBlockNode<T>> }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** Whether a stored node is a block node with a named entry and an object of fields. */
export function isSupatypeBlockNode(node: SerializedLexicalNode): node is SerializedSupatypeBlockNode {
  if (node.type !== SUPATYPE_BLOCK_NODE_TYPE) return false
  const block = node["block"]
  return isRecord(block) && typeof block["type"] === "string" && block["type"] !== "" && isRecord(block["data"])
}
