import { SUPATYPE_BLOCK_NODE_TYPE, isSupatypeBlockNode } from "@supatype/types/lexical"
import type { BlockEntry } from "./block-ops.js"
import { isJsonObject } from "./json.js"

/** The most a page may write into a rich text field in one message, in bytes of its JSON. */
export const MAX_DOCUMENT_BYTES = 1024 * 1024

/** A rich text document as stored: a JSON object whose `root` is the node every other node sits under. */
export type RichTextDocument = Record<string, unknown>

/** True when `value` is a document Studio will keep: an object with a `root` of type `root`, under the size cap. */
export function isStorableDocument(value: unknown): value is RichTextDocument {
  if (!isJsonObject(value)) return false
  const root = value["root"]
  if (!isJsonObject(root) || root["type"] !== "root") return false
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length < MAX_DOCUMENT_BYTES
  } catch {
    // A value a page built with a cycle or a BigInt cannot be serialised, so it cannot be stored.
    return false
  }
}

/** A document with nothing in it, the one a first block is inserted into. */
export function emptyDocument(): RichTextDocument {
  return { root: { type: "root", version: 1, direction: null, format: "", indent: 0, children: [] } }
}

/** The nodes directly under the document's root, or null when the value is not a document. */
function rootChildren(doc: unknown): unknown[] | null {
  if (!isJsonObject(doc)) return null
  const root = doc["root"]
  if (!isJsonObject(root)) return null
  const children = root["children"]
  return Array.isArray(children) ? children : []
}

/** `doc` with its root's children replaced by `children`; everything else on the root and the document is kept. */
function withChildren(doc: unknown, children: unknown[]): RichTextDocument {
  const base = isJsonObject(doc) ? doc : emptyDocument()
  const root = isJsonObject(base["root"]) ? base["root"] : emptyDocument()["root"]
  return { ...base, root: { ...(isJsonObject(root) ? root : {}), children } }
}

/** The block the node at root child `index` holds, or null when that child is not a block node. */
export function blockNodeAt(doc: unknown, index: number): BlockEntry | null {
  const node = rootChildren(doc)?.[index]
  return isSupatypeBlockNode(node) ? { ...node.block } : null
}

/** `doc` with the block node at root child `index` holding `entry`, other keys of the node kept; null when that child is not a block node. */
export function withBlockNodeAt(doc: unknown, index: number, entry: BlockEntry): RichTextDocument | null {
  const children = rootChildren(doc)
  const node = children?.[index]
  if (children === null || !isSupatypeBlockNode(node)) return null
  return withChildren(doc, children.map((child, i) => (i === index ? { ...node, block: { ...node.block, ...entry } } : child)))
}

/** The node a block is stored as in a document. */
function blockNode(entry: BlockEntry): Record<string, unknown> {
  return { type: SUPATYPE_BLOCK_NODE_TYPE, version: 1, block: entry }
}

/** `doc` with a block node for each of `entries` inserted from root child `index`, clamped to the ends; an empty document when `doc` is none. */
export function withBlockNodesInserted(doc: unknown, entries: readonly BlockEntry[], index: number): RichTextDocument {
  const children = rootChildren(doc) ?? []
  const at = Math.max(0, Math.min(index, children.length))
  return withChildren(doc, [...children.slice(0, at), ...entries.map(blockNode), ...children.slice(at)])
}

/** How many nodes sit directly under the document's root. */
export function nodeCount(doc: unknown): number {
  return rootChildren(doc)?.length ?? 0
}
