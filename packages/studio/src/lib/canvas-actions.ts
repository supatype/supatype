import type { BridgeMessage } from "@supatype/client/bindings"
import type { BlockTypeConfig, FieldConfig } from "../config.js"
import { blockTypesOf } from "../widgets/BlocksWidget.js"
import {
  blockEntriesOf,
  duplicatedBlocks,
  insertedBlocks,
  relocatedBlocks,
  removedBlock,
  type BlockEntry,
} from "./block-ops.js"
import { blockAtPath, editLevel, holdsBlocks, levelAt, MAX_BLOCK_DEPTH, offeredBlockTypes, type BlockLevel } from "./block-tree.js"
import { getLocalizedEditValue, setLocalizedFieldValue } from "./localized-field.js"

/** The block selected in the canvas: the field it belongs to and its index path from that field (one index per level). */
export interface CanvasSelection {
  field: string
  path: number[]
}

/** The form and editor a page message is applied against. */
export interface CanvasContext {
  /** The model's blocks fields, as the form shows them. */
  fields: readonly FieldConfig[]
  values: Record<string, unknown>
  locale: string
  /** False for a reader: their page messages may select, never change. */
  canWrite: boolean
}

/** Where a block is to be inserted: the field and the index path the new block takes. */
export interface CanvasInsertAt {
  field: string
  at: number[]
}

/** What a page message asks Studio to do. */
export type CanvasEffect =
  | { kind: "select"; selection: CanvasSelection }
  /** Set `field` to `value` through the form's change handler, then select the block at `select`. */
  | { kind: "change"; field: string; value: unknown; select: number[] | null }
  /** Ask which block type to insert at `at`. */
  | { kind: "add"; field: string; at: number[] }

/** The fields among `fields` that hold blocks. */
export function blocksFieldsOf(fields: readonly FieldConfig[]): FieldConfig[] {
  return fields.filter((f) => f.widget === "blocks" && f.hidden !== true)
}

/** The blocks `field` holds in `locale`: the one array when it is shared, that locale's array when it is not. */
export function blocksIn(values: Record<string, unknown>, field: FieldConfig, locale: string): BlockEntry[] {
  return blockEntriesOf(getLocalizedEditValue(values[field.name], field.localized, locale))
}

/** The value `field` holds once its blocks in `locale` are `next`, other locales untouched. */
export function withBlocks(values: Record<string, unknown>, field: FieldConfig, locale: string, next: BlockEntry[]): unknown {
  return setLocalizedFieldValue(values[field.name], field.localized, locale, next)
}

/** True for a path the bridge may carry: one to `MAX_BLOCK_DEPTH` whole, non-negative indexes. */
export function isBlockPath(path: readonly number[]): boolean {
  return path.length >= 1 && path.length <= MAX_BLOCK_DEPTH && path.every((i) => Number.isInteger(i) && i >= 0)
}

/** Everything but the last index of `path`: the path of the list the block sits in. */
function parentOf(path: readonly number[]): number[] {
  return path.slice(0, -1)
}

/** The index of the block within its list. */
function indexOf(path: readonly number[]): number {
  return path[path.length - 1] ?? 0
}

interface Target {
  field: FieldConfig
  root: BlockLevel
  locale: string
}

function targetOf(ctx: CanvasContext, name: string): Target | null {
  const field = ctx.fields.find((f) => f.name === name)
  if (field === undefined) return null
  return { field, root: { blocks: blocksIn(ctx.values, field, ctx.locale), blockTypes: blockTypesOf(field.options) }, locale: ctx.locale }
}

/** The change that sets the field to what `edit` makes of the list at `parent`, selecting `select`; null when `edit` refuses. */
function changeAt(
  ctx: CanvasContext,
  target: Target,
  edit: { parent: readonly number[]; apply: (blocks: BlockEntry[], types: BlockTypeConfig[]) => BlockEntry[] | null },
  select: number[] | null,
): CanvasEffect | null {
  if (edit.parent.length >= MAX_BLOCK_DEPTH) return null
  const next = editLevel(target.root, { parent: edit.parent, locale: target.locale }, edit.apply)
  if (next === null) return null
  return { kind: "change", field: target.field.name, value: withBlocks(ctx.values, target.field, ctx.locale, next), select }
}

function selectEffect(target: Target, path: readonly number[]): CanvasEffect | null {
  if (!isBlockPath(path) || blockAtPath(target.root, path, target.locale) === null) return null
  return { kind: "select", selection: { field: target.field.name, path: [...path] } }
}

function moveEffect(ctx: CanvasContext, target: Target, move: { from: readonly number[]; to: readonly number[] }): CanvasEffect | null {
  const { from, to } = move
  if (!isBlockPath(from) || !isBlockPath(to)) return null
  const parent = parentOf(from)
  // A block moves within the list it is in: a move to another parent would change its depth.
  if (parent.length !== to.length - 1 || parent.some((index, i) => index !== to[i])) return null
  return changeAt(ctx, target, { parent, apply: (blocks) => relocatedBlocks(blocks, indexOf(from), indexOf(to)) }, [...to])
}

function duplicateEffect(ctx: CanvasContext, target: Target, path: readonly number[]): CanvasEffect | null {
  if (!isBlockPath(path)) return null
  const parent = parentOf(path)
  return changeAt(ctx, target, { parent, apply: (blocks) => duplicatedBlocks(blocks, indexOf(path)) }, [...parent, indexOf(path) + 1])
}

function deleteEffect(ctx: CanvasContext, target: Target, path: readonly number[]): CanvasEffect | null {
  if (!isBlockPath(path)) return null
  const apply = (blocks: BlockEntry[]): BlockEntry[] | null => (blocks[indexOf(path)] === undefined ? null : removedBlock(blocks, indexOf(path)))
  return changeAt(ctx, target, { parent: parentOf(path), apply }, null)
}

function addEffect(target: Target, at: readonly number[]): CanvasEffect | null {
  if (!isBlockPath(at) || levelAt(target.root, parentOf(at), target.locale) === null) return null
  return { kind: "add", field: target.field.name, at: [...at] }
}

/** The writes a page may ask for, which a reader's Studio refuses. */
const WRITES: ReadonlySet<BridgeMessage["type"]> = new Set([
  "supatype:block-move",
  "supatype:block-duplicate",
  "supatype:block-delete",
  "supatype:block-add",
])

function applyToTarget(message: BridgeMessage, ctx: CanvasContext, target: Target): CanvasEffect | null {
  switch (message.type) {
    case "supatype:block-select": return selectEffect(target, message.path)
    case "supatype:block-move": return moveEffect(ctx, target, { from: message.from, to: message.to })
    case "supatype:block-duplicate": return duplicateEffect(ctx, target, message.path)
    case "supatype:block-delete": return deleteEffect(ctx, target, message.path)
    case "supatype:block-add": return addEffect(target, message.at)
    default: return null
  }
}

/**
 * What a page message asks of the form, or null when it asks nothing Studio can do: not a block
 * message, a field the model has no blocks in, a block that is not there, a path past the depth
 * limit, a move to another list, or a write from a reader's session. The array operations are
 * `block-ops`', the same ones the form's widget uses, applied to the list the path names.
 */
export function effectOf(message: BridgeMessage, ctx: CanvasContext): CanvasEffect | null {
  if (!ctx.canWrite && WRITES.has(message.type)) return null
  if (!("field" in message)) return null
  const target = targetOf(ctx, message.field)
  return target === null ? null : applyToTarget(message, ctx, target)
}

/** The block types the list an add lands in may offer: none that would nest past the depth limit. */
export function addableTypes(ctx: CanvasContext, add: CanvasInsertAt): BlockTypeConfig[] {
  const target = targetOf(ctx, add.field)
  const level = target === null ? null : levelAt(target.root, parentOf(add.at), target.locale)
  return level === null ? [] : offeredBlockTypes(level.blockTypes, add.at.length)
}

/** The value `field` holds after a block of `typeName` is inserted at `at`, and where it landed. */
export function insertEffect(ctx: CanvasContext, add: CanvasInsertAt, typeName: string): CanvasEffect | null {
  return insertEntriesEffect(ctx, add, [{ type: typeName, data: {} }])
}

/** The value `field` holds after `entries` are inserted from `at`, with the first of them selected. */
export function insertEntriesEffect(ctx: CanvasContext, add: CanvasInsertAt, entries: readonly BlockEntry[]): CanvasEffect | null {
  const target = targetOf(ctx, add.field)
  if (target === null || entries.length === 0 || !isBlockPath(add.at)) return null
  const parent = parentOf(add.at)
  const apply = (blocks: BlockEntry[], types: BlockTypeConfig[]): BlockEntry[] | null => {
    if (!fitsDepth(entries, types, add.at.length)) return null
    return insertedBlocks(blocks, entries, indexOf(add.at))
  }
  const landed = (len: number): number => Math.min(indexOf(add.at), len)
  const level = levelAt(target.root, parent, target.locale)
  return level === null ? null : changeAt(ctx, target, { parent, apply }, [...parent, landed(level.blocks.length)])
}

/** True when every entry may sit at `depth`: at the limit, none may hold a blocks field of its own. */
function fitsDepth(entries: readonly BlockEntry[], types: BlockTypeConfig[], depth: number): boolean {
  if (depth < MAX_BLOCK_DEPTH) return true
  return entries.every((entry) => {
    const type = types.find((bt) => bt.name === entry.type)
    return type === undefined || !holdsBlocks(type)
  })
}
