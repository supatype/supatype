import { isSupatypeBlockNode, type SerializedLexicalNode } from "@supatype/types/lexical"
import type { BlockEntry } from "./block-ops.js"
import { isJsonObject } from "./json.js"
import { lexicalPlainText } from "./localized-field.js"

/** A rich text document read for a person: its words, and the blocks it holds in order. */
export interface RichTextSummary {
  text: string
  /** The type name of each block node, in document order. */
  blocks: string[]
}

/** The top-level nodes of a stored rich text document, or null when `value` is not one. */
function rootChildren(value: unknown): SerializedLexicalNode[] | null {
  if (!isJsonObject(value) || !isJsonObject(value["root"])) return null
  const children = value["root"]["children"]
  return Array.isArray(children) ? children.filter(isJsonObject).map((c) => ({ type: String(c["type"] ?? ""), version: 1, ...c })) : []
}

/** The blocks a stored rich text document holds, in order; empty for any other value. */
export function richTextBlocks(value: unknown): BlockEntry[] {
  const out: BlockEntry[] = []
  for (const node of rootChildren(value) ?? []) {
    if (isSupatypeBlockNode(node)) out.push({ type: node.block.type, data: node.block.data })
  }
  return out
}

/** The words and block names of a stored rich text document; null for any other value. */
export function summariseRichText(value: unknown): RichTextSummary | null {
  if (rootChildren(value) === null) return null
  return { text: lexicalPlainText(value), blocks: richTextBlocks(value).map((b) => b.type) }
}

/** True when a rich text document has no words and no blocks. */
export function isEmptyRichText(value: unknown): boolean {
  const summary = summariseRichText(value)
  return summary !== null && summary.text.trim() === "" && summary.blocks.length === 0
}
