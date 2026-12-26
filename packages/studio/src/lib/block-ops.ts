import { toBlockEntry, type BlockEntry as StoredBlockEntry } from "@supatype/types/lexical"
import type { BlockTypeConfig } from "../config.js"

/** One stored block: its type and its fields, and whatever else the entry carries. */
export interface BlockEntry extends StoredBlockEntry {
  /** Whatever else a stored block carries, kept as it is when the block is edited. */
  [key: string]: unknown
}

/** The block type named `name` among `types`, or undefined when there is none. */
export function blockTypeNamed<T extends { name: string }>(types: readonly T[], name: string | undefined): T | undefined {
  return types.find((type) => type.name === name)
}

/** The blocks a stored value holds; anything in it that is not an object is left out. */
export function blockEntriesOf(value: unknown): BlockEntry[] {
  if (!Array.isArray(value)) return []
  return value.map(toBlockEntry).filter((entry): entry is BlockEntry => entry !== null)
}

/** `blocks` with the one at `index` swapped with its neighbour, or null when there is none that way. */
export function movedBlocks(blocks: BlockEntry[], index: number, direction: -1 | 1): BlockEntry[] | null {
  const target = index + direction
  if (index < 0 || index >= blocks.length || target < 0 || target >= blocks.length) return null
  const next = [...blocks]
  const temp = next[index]!
  next[index] = next[target]!
  next[target] = temp
  return next
}

/** `blocks` with a deep copy of the one at `index` inserted after it, or null when there is none. */
export function duplicatedBlocks(blocks: BlockEntry[], index: number): BlockEntry[] | null {
  const source = blocks[index]
  const copy = source === undefined ? null : toBlockEntry(JSON.parse(JSON.stringify(source)))
  if (copy === null) return null
  const next = [...blocks]
  next.splice(index + 1, 0, copy)
  return next
}

/** `blocks` with an empty block of `typeName` inserted so it sits at index `at` (the end when `at` is past it). */
export function insertedBlock(blocks: BlockEntry[], typeName: string, at: number): BlockEntry[] {
  return insertedBlocks(blocks, [{ type: typeName, data: {} }], at)
}

/** `blocks` with `entries` inserted so the first sits at index `at` (the end when `at` is past it). */
export function insertedBlocks(blocks: BlockEntry[], entries: readonly BlockEntry[], at: number): BlockEntry[] {
  const next = [...blocks]
  next.splice(Math.min(Math.max(at, 0), blocks.length), 0, ...entries)
  return next
}

/** `blocks` with an empty block of `typeName` added at the end. */
export function addedBlock(blocks: BlockEntry[], typeName: string): BlockEntry[] {
  return insertedBlock(blocks, typeName, blocks.length)
}

/** `blocks` with the one at `from` taken out and put back at index `to`; null when either names no block or they are the same. */
export function relocatedBlocks(blocks: BlockEntry[], from: number, to: number): BlockEntry[] | null {
  const moving = blocks[from]
  if (moving === undefined || from === to || to < 0 || to >= blocks.length) return null
  const next = blocks.filter((_, i) => i !== from)
  next.splice(to, 0, moving)
  return next
}

/** `blocks` without the one at `index`. */
export function removedBlock(blocks: BlockEntry[], index: number): BlockEntry[] {
  return blocks.filter((_, i) => i !== index)
}

/** Where the block at `from` ends up when it is dropped into gap `slot` (see {@link droppedBlocks}). */
export function droppedIndex(from: number, slot: number): number {
  return slot > from ? slot - 1 : slot
}

/**
 * `blocks` after the one at `from` is dropped into gap `slot`, where gap 0 is above the first block
 * and gap `blocks.length` is below the last. Null when the drop leaves the order as it was.
 */
export function droppedBlocks(blocks: BlockEntry[], from: number, slot: number): BlockEntry[] | null {
  return relocatedBlocks(blocks, from, droppedIndex(from, slot))
}

/** The type the line at the end of a list adds: the first that is nothing but one piece of rich text. */
export function defaultTextType(blockTypes: readonly BlockTypeConfig[]): BlockTypeConfig | undefined {
  return blockTypes.find((type) => type.fields.length === 1 && type.fields[0]?.widget === "richtext")
}
