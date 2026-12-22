import { isJsonObject } from "./json.js"

/** One stored block: its type and its fields, and whatever else the entry carries. */
export interface BlockEntry {
  type: string
  data: Record<string, unknown>
  /** Whatever else a stored block carries, kept as it is when the block is edited. */
  [key: string]: unknown
}

/** A stored block, with `type` and `data` read defensively; anything that is not an object is no block. */
export function toBlockEntry(raw: unknown): BlockEntry | null {
  if (!isJsonObject(raw)) return null
  const { type, data } = raw
  return { ...raw, type: typeof type === "string" ? type : "", data: isJsonObject(data) ? data : {} }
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
