import { MAX_BLOCK_PATH_DEPTH } from "@supatype/client/bindings"
import type { BlockTypeConfig, FieldConfig } from "../config.js"
import { blockTypesOf } from "../widgets/BlocksWidget.js"
import { blockEntriesOf, type BlockEntry } from "./block-ops.js"
import { getLocalizedEditValue, setLocalizedFieldValue } from "./localized-field.js"

/** The deepest block path the bridge carries: a block in a list nested three levels down. */
export const MAX_BLOCK_DEPTH = MAX_BLOCK_PATH_DEPTH

/** One list of blocks, with the block types it may hold. */
export interface BlockLevel {
  blocks: BlockEntry[]
  blockTypes: BlockTypeConfig[]
}

/** The blocks sub-field a block of `type` nests its children in: the first one it declares. */
export function nestedBlocksField(type: BlockTypeConfig | undefined): FieldConfig | undefined {
  return type?.fields.find((f) => f.widget === "blocks" && f.hidden !== true)
}

/** True when `type` holds a blocks field, so adding it opens one more level. */
export function holdsBlocks(type: BlockTypeConfig): boolean {
  return nestedBlocksField(type) !== undefined
}

/** The block types a list at `depth` (1 is the top) may offer: none that would open a level past the limit. */
export function offeredBlockTypes(blockTypes: BlockTypeConfig[], depth: number): BlockTypeConfig[] {
  return depth >= MAX_BLOCK_DEPTH ? blockTypes.filter((bt) => !holdsBlocks(bt)) : blockTypes
}

/** The list the children of `block` live in, or null when its type has no blocks field. */
function childLevel(block: BlockEntry, level: BlockLevel, locale: string): { field: FieldConfig; level: BlockLevel } | null {
  const field = nestedBlocksField(level.blockTypes.find((bt) => bt.name === block.type))
  if (field === undefined) return null
  const blocks = blockEntriesOf(getLocalizedEditValue(block.data[field.name], field.localized, locale))
  return { field, level: { blocks, blockTypes: blockTypesOf(field.options) } }
}

/** The list of blocks whose parent is at `parent` (empty for the top list), or null when the path leaves the tree. */
export function levelAt(root: BlockLevel, parent: readonly number[], locale: string): BlockLevel | null {
  if (parent.length >= MAX_BLOCK_DEPTH) return null
  let level = root
  for (const index of parent) {
    const block = level.blocks[index]
    const child = block === undefined ? null : childLevel(block, level, locale)
    if (child === null) return null
    level = child.level
  }
  return level
}

/** `root` with the list at `parent` replaced by `edit` of it; null when the path is not there or `edit` refuses. */
export function editLevel(
  root: BlockLevel,
  where: { parent: readonly number[]; locale: string },
  edit: (blocks: BlockEntry[], blockTypes: BlockTypeConfig[]) => BlockEntry[] | null,
): BlockEntry[] | null {
  if (where.parent.length >= MAX_BLOCK_DEPTH) return null
  const [head, ...rest] = where.parent
  if (head === undefined) return edit(root.blocks, root.blockTypes)
  const block = root.blocks[head]
  const child = block === undefined ? null : childLevel(block, root, where.locale)
  const next = child === null ? null : editLevel(child.level, { parent: rest, locale: where.locale }, edit)
  if (block === undefined || child === null || next === null) return null
  const data = { ...block.data, [child.field.name]: setLocalizedFieldValue(block.data[child.field.name], child.field.localized, where.locale, next) }
  return root.blocks.map((b, i) => (i === head ? { ...block, data } : b))
}

/** The block at `path`, or null when nothing is there. */
export function blockAtPath(root: BlockLevel, path: readonly number[], locale: string): BlockEntry | null {
  const index = path[path.length - 1]
  if (index === undefined) return null
  return levelAt(root, path.slice(0, -1), locale)?.blocks[index] ?? null
}

/** The field a list of blocks is stored in, the raw value it holds, and how to write a new raw value back through the top field. */
export interface ListBinding {
  config: FieldConfig
  value: unknown
  /** The top field's new value once this list's raw value is `next`. */
  set: (next: unknown) => unknown
}

/** The binding of the list at `parent` inside `field` (empty `parent` is the field itself), or null when the path leaves the tree. */
export function listBinding(field: FieldConfig, value: unknown, parent: readonly number[], locale: string): ListBinding | null {
  const [head, ...rest] = parent
  if (head === undefined) return { config: field, value, set: (next) => next }
  const blocks = blockEntriesOf(getLocalizedEditValue(value, field.localized, locale))
  const block = blocks[head]
  const sub = nestedBlocksField(blockTypesOf(field.options).find((bt) => bt.name === block?.type))
  if (block === undefined || sub === undefined) return null
  const inner = listBinding(sub, block.data[sub.name], rest, locale)
  if (inner === null) return null
  const set = (next: unknown): unknown => {
    const data = { ...block.data, [sub.name]: inner.set(next) }
    return setLocalizedFieldValue(value, field.localized, locale, blocks.map((b, i) => (i === head ? { ...block, data } : b)))
  }
  return { ...inner, set }
}
