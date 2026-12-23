import { isSupatypeBlockNode } from "@supatype/types/lexical"
import type { BlockEntry } from "./block-ops.js"
import { isJsonObject } from "./json.js"
import { lexicalPlainText } from "./localized-field.js"

/** A stored rich text document read for a person: its words, and the blocks it holds in order. */
export interface RichTextReading {
  text: string
  blocks: BlockEntry[]
}

/** The words and blocks of a stored rich text document, in one pass over its root; null for any other value. */
export function readRichText(value: unknown): RichTextReading | null {
  if (!isJsonObject(value) || !isJsonObject(value["root"])) return null
  const children = value["root"]["children"]
  const nodes: unknown[] = Array.isArray(children) ? children : []
  const blocks = nodes.filter(isSupatypeBlockNode).map(({ block }) => ({ type: block.type, data: block.data }))
  return { text: lexicalPlainText(value), blocks }
}
