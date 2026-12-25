import { MAX_BLOCK_PATH_DEPTH, stepIndex, type BlockPath, type BlockStep } from "@supatype/client/bindings"
import type { BlockTypeConfig, FieldConfig } from "../config.js"
import { blockTypesOf } from "../widgets/BlocksWidget.js"
import { blockEntriesOf, blockTypeNamed, type BlockEntry } from "./block-ops.js"
import { getLocalizedEditValue, setLocalizedFieldValue } from "./localized-field.js"

/** One list of blocks, with the block types it may hold. */
export interface BlockLevel {
  blocks: BlockEntry[]
  blockTypes: BlockTypeConfig[]
}

/** The blocks sub-field of `type` called `name`: the list a path step names. Undefined when the type has no such visible blocks field. */
export function nestedBlocksField(type: BlockTypeConfig | undefined, name: string): FieldConfig | undefined {
  return type?.fields.find((f) => f.widget === "blocks" && f.hidden !== true && f.name === name)
}

/** The list the children of `block` live in, in its blocks field `name`, or null when its type has no such field. */
function childLevel(block: BlockEntry, level: BlockLevel, step: { name: string; locale: string }): { field: FieldConfig; level: BlockLevel } | null {
  const field = nestedBlocksField(blockTypeNamed(level.blockTypes, block.type), step.name)
  if (field === undefined) return null
  const blocks = blockEntriesOf(getLocalizedEditValue(block.data[field.name], field.localized, step.locale))
  return { field, level: { blocks, blockTypes: blockTypesOf(field.options) } }
}

/**
 * The list a block at `path` sits in (or is inserted into), or null when the path leaves the tree: a
 * step names a field its block's type does not have, or an index with no block. Each step after the first
 * names the blocks field of the block the step before it picked.
 */
export function levelAt(root: BlockLevel, path: BlockPath, locale: string): BlockLevel | null {
  if (path.length > MAX_BLOCK_PATH_DEPTH) return null
  let level = root
  for (const [depth, outer] of path.slice(0, -1).entries()) {
    const block = level.blocks[stepIndex(outer)]
    const named = path[depth + 1]?.field
    const child = block === undefined || named === undefined ? null : childLevel(block, level, { name: named, locale })
    if (child === null) return null
    level = child.level
  }
  return level
}

/** `root` with the list that holds `path` replaced by `edit` of it; null when the path is not there or `edit` refuses. */
export function editLevel(
  root: BlockLevel,
  where: { path: BlockPath; locale: string },
  edit: (blocks: BlockEntry[], blockTypes: BlockTypeConfig[]) => BlockEntry[] | null,
): BlockEntry[] | null {
  if (where.path.length > MAX_BLOCK_PATH_DEPTH) return null
  const [head, inner] = where.path
  if (inner === undefined) return edit(root.blocks, root.blockTypes)
  const block = root.blocks[headIndex(head)]
  const child = block === undefined ? null : childLevel(block, root, { name: inner.field, locale: where.locale })
  const next = child === null ? null : editLevel(child.level, { path: where.path.slice(1), locale: where.locale }, edit)
  if (block === undefined || child === null || next === null) return null
  const data = { ...block.data, [child.field.name]: setLocalizedFieldValue(block.data[child.field.name], child.field.localized, where.locale, next) }
  return root.blocks.map((b, i) => (i === headIndex(head) ? { ...block, data } : b))
}

/** The index a path step points at, or -1 when there is no step. */
function headIndex(step: BlockStep | undefined): number {
  return step === undefined ? -1 : stepIndex(step)
}

/** The block at `path`, or null when nothing is there. */
export function blockAtPath(root: BlockLevel, path: BlockPath, locale: string): BlockEntry | null {
  const last = path[path.length - 1]
  if (last === undefined) return null
  return levelAt(root, path, locale)?.blocks[stepIndex(last)] ?? null
}

/** The field a list of blocks is stored in, the raw value it holds, and how to write a new raw value back through the top field. */
export interface ListBinding {
  config: FieldConfig
  value: unknown
  /** The top field's new value once this list's raw value is `next`. */
  set: (next: unknown) => unknown
}

/** The binding of the list that holds the block at `path` inside `field` (a one-step path is `field` itself), or null when the path leaves the tree. */
export function listBinding(field: FieldConfig, value: unknown, path: BlockPath, locale: string): ListBinding | null {
  const [head, inner] = path
  if (inner === undefined) return { config: field, value, set: (next) => next }
  const blocks = blockEntriesOf(getLocalizedEditValue(value, field.localized, locale))
  const block = blocks[headIndex(head)]
  const sub = nestedBlocksField(blockTypeNamed(blockTypesOf(field.options), block?.type), inner.field)
  if (block === undefined || sub === undefined) return null
  const bound = listBinding(sub, block.data[sub.name], path.slice(1), locale)
  if (bound === null) return null
  const set = (next: unknown): unknown => {
    const data = { ...block.data, [sub.name]: bound.set(next) }
    return setLocalizedFieldValue(value, field.localized, locale, blocks.map((b, i) => (i === headIndex(head) ? { ...block, data } : b)))
  }
  return { ...bound, set }
}
