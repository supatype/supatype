import type { BridgeMessage } from "@supatype/client/bindings"
import type { FieldConfig } from "../config.js"
import {
  blockEntriesOf,
  duplicatedBlocks,
  insertedBlocks,
  relocatedBlocks,
  removedBlock,
  type BlockEntry,
} from "./block-ops.js"
import { getLocalizedEditValue, setLocalizedFieldValue } from "./localized-field.js"

/** The block selected in the canvas: the field it belongs to and its index in that field's array. */
export interface CanvasSelection {
  field: string
  index: number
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

/** What a page message asks Studio to do. */
export type CanvasEffect =
  | { kind: "select"; selection: CanvasSelection }
  /** Set `field` to `value` through the form's change handler, then select `select` when it is a block. */
  | { kind: "change"; field: string; value: unknown; select: number | null }
  /** Ask which block type to insert at `at`. */
  | { kind: "add"; field: string; at: number }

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

/** The only level of nesting the canvas addresses: a path of one index. Deeper paths wait for nested blocks. */
function topLevel(path: readonly number[]): number | null {
  return path.length === 1 ? (path[0] ?? null) : null
}

interface Target {
  field: FieldConfig
  blocks: BlockEntry[]
}

function targetOf(ctx: CanvasContext, name: string): Target | null {
  const field = ctx.fields.find((f) => f.name === name)
  return field === undefined ? null : { field, blocks: blocksIn(ctx.values, field, ctx.locale) }
}

function changeTo(ctx: CanvasContext, target: Target, next: BlockEntry[] | null, select: number | null): CanvasEffect | null {
  if (next === null) return null
  return { kind: "change", field: target.field.name, value: withBlocks(ctx.values, target.field, ctx.locale, next), select }
}

function selectEffect(target: Target, index: number | null): CanvasEffect | null {
  if (index === null || target.blocks[index] === undefined) return null
  return { kind: "select", selection: { field: target.field.name, index } }
}

function moveEffect(ctx: CanvasContext, target: Target, from: number | null, to: number | null): CanvasEffect | null {
  if (from === null || to === null) return null
  return changeTo(ctx, target, relocatedBlocks(target.blocks, from, to), to)
}

function duplicateEffect(ctx: CanvasContext, target: Target, index: number | null): CanvasEffect | null {
  if (index === null) return null
  return changeTo(ctx, target, duplicatedBlocks(target.blocks, index), index + 1)
}

function deleteEffect(ctx: CanvasContext, target: Target, index: number | null): CanvasEffect | null {
  if (index === null || target.blocks[index] === undefined) return null
  return changeTo(ctx, target, removedBlock(target.blocks, index), null)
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
    case "supatype:block-select": return selectEffect(target, topLevel(message.path))
    case "supatype:block-move": return moveEffect(ctx, target, topLevel(message.from), topLevel(message.to))
    case "supatype:block-duplicate": return duplicateEffect(ctx, target, topLevel(message.path))
    case "supatype:block-delete": return deleteEffect(ctx, target, topLevel(message.path))
    case "supatype:block-add": {
      const at = topLevel(message.at)
      return at === null ? null : { kind: "add", field: target.field.name, at }
    }
    default: return null
  }
}

/**
 * What a page message asks of the form, or null when it asks nothing Studio can do: not a block
 * message, a field the model has no blocks in, a block that is not there, a nested path, or a write
 * from a reader's session. The array operations are `block-ops`', the same ones the form's widget uses.
 */
export function effectOf(message: BridgeMessage, ctx: CanvasContext): CanvasEffect | null {
  if (!ctx.canWrite && WRITES.has(message.type)) return null
  if (!("field" in message)) return null
  const target = targetOf(ctx, message.field)
  return target === null ? null : applyToTarget(message, ctx, target)
}

/** The value `field` holds after a block of `typeName` is inserted at `at`, and where it landed. */
export function insertEffect(ctx: CanvasContext, add: { field: string; at: number }, typeName: string): CanvasEffect | null {
  return insertEntriesEffect(ctx, add, [{ type: typeName, data: {} }])
}

/** The value `field` holds after `entries` are inserted from `at`, with the first of them selected. */
export function insertEntriesEffect(ctx: CanvasContext, add: { field: string; at: number }, entries: readonly BlockEntry[]): CanvasEffect | null {
  const target = targetOf(ctx, add.field)
  if (target === null || entries.length === 0) return null
  return changeTo(ctx, target, insertedBlocks(target.blocks, entries, add.at), Math.min(add.at, target.blocks.length))
}
