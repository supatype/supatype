import { isNodeStep, lastIndex, siblingPath, type BlockPath, type BlockStep, type BridgeMessage } from "@supatype/client/bindings"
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
import { blockAtPath, editLevel, levelAt, type BlockLevel } from "./block-tree.js"
import { getLocalizedEditValue, setLocalizedFieldValue } from "./localized-field.js"

/** The block selected in the canvas: the field it belongs to and its path from that field (one named step per level). */
export interface CanvasSelection {
  field: string
  path: BlockPath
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

/** Where a block is to be inserted: the field and the path the new block takes. */
export interface CanvasInsertAt {
  field: string
  at: BlockPath
}

/** What a page message asks Studio to do. */
export type CanvasEffect =
  | { kind: "select"; selection: CanvasSelection }
  /** Set `field` to `value` through the form's change handler, then select the block at `select`. */
  | { kind: "change"; field: string; value: unknown; select: BlockPath | null }
  /** Ask which block type to insert at `at`. */
  | { kind: "add"; field: string; at: BlockPath }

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

/** True when two steps point at the same block: the same kind of step and the same position. */
function sameStep(a: BlockStep, b: BlockStep | undefined): boolean {
  if (b === undefined) return false
  return isNodeStep(a) ? isNodeStep(b) && a.node === b.node : !isNodeStep(b) && a.index === b.index
}

/** True when `a` and `b` are blocks of one list: the same steps down to the last, which names the same field. */
function sameList(a: BlockPath, b: BlockPath): boolean {
  return a.length === b.length && a.every((step, i) => step.field === b[i]?.field && (i === a.length - 1 || sameStep(step, b[i])))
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

/** The change that sets the field to what `edit` makes of the list holding `path`, selecting `select`; null when `edit` refuses. */
function changeAt(
  ctx: CanvasContext,
  target: Target,
  edit: { path: BlockPath; apply: (blocks: BlockEntry[], types: BlockTypeConfig[]) => BlockEntry[] | null },
  select: BlockPath | null,
): CanvasEffect | null {
  const next = editLevel(target.root, { path: edit.path, locale: target.locale }, edit.apply)
  if (next === null) return null
  return { kind: "change", field: target.field.name, value: withBlocks(ctx.values, target.field, ctx.locale, next), select }
}

function selectEffect(target: Target, path: BlockPath): CanvasEffect | null {
  if (blockAtPath(target.root, path, target.locale) === null) return null
  return { kind: "select", selection: { field: target.field.name, path: [...path] } }
}

function moveEffect(ctx: CanvasContext, target: Target, move: { from: BlockPath; to: BlockPath }): CanvasEffect | null {
  const { from, to } = move
  // A block moves within the list it is in: a move to another list, by parent or by field, would change its depth or its type rules.
  if (!sameList(from, to)) return null
  return changeAt(ctx, target, { path: from, apply: (blocks) => relocatedBlocks(blocks, lastIndex(from), lastIndex(to)) }, [...to])
}

function duplicateEffect(ctx: CanvasContext, target: Target, path: BlockPath): CanvasEffect | null {
  return changeAt(ctx, target, { path, apply: (blocks) => duplicatedBlocks(blocks, lastIndex(path)) }, siblingPath(path, lastIndex(path) + 1))
}

function deleteEffect(ctx: CanvasContext, target: Target, path: BlockPath): CanvasEffect | null {
  const apply = (blocks: BlockEntry[]): BlockEntry[] | null => (blocks[lastIndex(path)] === undefined ? null : removedBlock(blocks, lastIndex(path)))
  return changeAt(ctx, target, { path, apply }, null)
}

function addEffect(target: Target, at: BlockPath): CanvasEffect | null {
  if (levelAt(target.root, at, target.locale) === null) return null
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
 * message, a field the model has no blocks in, a block that is not there, a path whose step names a
 * field its block type does not have, a move to another list, or a write from a reader's session.
 * The message is already a valid one (`parseBridgeMessage`: paths of one to three steps, each in the
 * message's own field), so the tree is the only thing left to check. The array operations are
 * `block-ops`', the same ones the form's widget uses, applied to the list the path names.
 */
export function effectOf(message: BridgeMessage, ctx: CanvasContext): CanvasEffect | null {
  if (!ctx.canWrite && WRITES.has(message.type)) return null
  if (!("field" in message)) return null
  const target = targetOf(ctx, message.field)
  return target === null ? null : applyToTarget(message, ctx, target)
}

/** The block types the list an add lands in holds; none when the list is not there. */
export function addableTypes(ctx: CanvasContext, add: CanvasInsertAt): BlockTypeConfig[] {
  const target = targetOf(ctx, add.field)
  const level = target === null ? null : levelAt(target.root, add.at, target.locale)
  return level === null ? [] : level.blockTypes
}

/** The value `field` holds after a block of `typeName` is inserted at `at`, and where it landed. */
export function insertEffect(ctx: CanvasContext, add: CanvasInsertAt, typeName: string): CanvasEffect | null {
  return insertEntriesEffect(ctx, add, [{ type: typeName, data: {} }])
}

/** The value `field` holds after `entries` are inserted from `at`, with the first of them selected. */
export function insertEntriesEffect(ctx: CanvasContext, add: CanvasInsertAt, entries: readonly BlockEntry[]): CanvasEffect | null {
  const target = targetOf(ctx, add.field)
  if (target === null || entries.length === 0) return null
  const apply = (blocks: BlockEntry[]): BlockEntry[] => insertedBlocks(blocks, entries, lastIndex(add.at))
  const level = levelAt(target.root, add.at, target.locale)
  const landed = siblingPath(add.at, Math.min(lastIndex(add.at), level?.blocks.length ?? 0))
  return level === null ? null : changeAt(ctx, target, { path: add.at, apply }, landed)
}
