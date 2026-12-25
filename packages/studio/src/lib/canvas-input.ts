import { isNodeStep, lastIndex, type BlockPath, type FieldInputMessage } from "@supatype/client/bindings"
import type { BlockTypeConfig, FieldConfig } from "../config.js"
import { blockTypesOf } from "../widgets/BlocksWidget.js"
import { blockWithField } from "../widgets/BlockFieldList.js"
import { blockEntriesOf, blockTypeNamed, type BlockEntry } from "./block-ops.js"
import { blockAtPath, editLevel, levelAt, type BlockLevel } from "./block-tree.js"
import { getLocalizedEditValue, setLocalizedFieldValue } from "./localized-field.js"
import { MAX_DOCUMENT_BYTES, blockNodeAt, isStorableDocument, withBlockNodeAt, type RichTextDocument } from "./richtext-doc-ops.js"

/** The form a page's typing is written into. */
export interface InputContext {
  fields: readonly FieldConfig[]
  values: Record<string, unknown>
  locale: string
}

/** The write a page's typing makes: the field to set and the value it takes, through the form's own change handler. */
export interface InputChange {
  field: string
  value: unknown
}

/** The widgets whose value is one plain string, the only kind a page may send text to. */
const STRING_WIDGETS: ReadonlySet<string> = new Set(["text", "textarea", "email", "url", "slug"])

/** `value` when `config` takes it: a plain string for a text field, a storable document for a rich text field; null otherwise. */
function acceptedValue(config: FieldConfig, value: FieldInputMessage["value"]): FieldInputMessage["value"] | null {
  if (config.hidden === true || config.readOnly === true) return null
  if (typeof value === "string") return STRING_WIDGETS.has(config.widget) && value.length < MAX_DOCUMENT_BYTES ? value : null
  return config.widget === "richtext" && isStorableDocument(value) ? value : null
}

/** The block a path names with the types its list may hold, in a blocks field or in a rich text document. */
export interface Located {
  entry: BlockEntry
  blockTypes: BlockTypeConfig[]
  /** The field's new value once the block is `next`. */
  replace: (next: BlockEntry) => unknown
}

function locateInBlocks(ctx: InputContext, field: FieldConfig, path: BlockPath): Located | null {
  const root: BlockLevel = { blocks: blockEntriesOf(getLocalizedEditValue(ctx.values[field.name], field.localized, ctx.locale)), blockTypes: blockTypesOf(field.options) }
  const level = levelAt(root, path, ctx.locale)
  const entry = blockAtPath(root, path, ctx.locale)
  if (level === null || entry === null) return null
  const replace = (next: BlockEntry): unknown => {
    const blocks = editLevel(root, { path, locale: ctx.locale }, (list) => list.map((b, i) => (i === lastIndex(path) ? next : b)))
    return blocks === null ? null : setLocalizedFieldValue(ctx.values[field.name], field.localized, ctx.locale, blocks)
  }
  return { entry, blockTypes: level.blockTypes, replace }
}

/** A rich text document a page edits: its field's config, the document in the language being edited, and how a new one is written back through the top field. */
export interface RichSite {
  config: FieldConfig
  doc: unknown
  /** The root child the path ends at. */
  node: number
  /** The top field's new value once the document is `next`; null when the block it sits in is gone. */
  write: (next: RichTextDocument) => unknown
}

/** The rich text field a node-ending path is in: the top field itself, or a rich text sub-field of the block the rest of the path names. */
export function richSiteOf(ctx: InputContext, field: FieldConfig, path: BlockPath): RichSite | null {
  const last = path[path.length - 1]
  const parent = path.slice(0, -1)
  if (last === undefined || !isNodeStep(last) || parent.some(isNodeStep)) return null
  if (parent.length === 0) return field.widget === "richtext" ? topSite(ctx, field, last.node) : null
  const holder = field.widget === "blocks" ? locateInBlocks(ctx, field, parent) : null
  const config = blockTypeNamed(holder?.blockTypes ?? [], holder?.entry.type)?.fields.find((f) => f.name === last.field)
  if (holder === null || config === undefined || config.widget !== "richtext" || config.hidden === true) return null
  const doc = getLocalizedEditValue(holder.entry.data[config.name], config.localized, ctx.locale)
  const write = (next: RichTextDocument): unknown => holder.replace(blockWithField(holder.entry, { name: config.name, config, locale: ctx.locale }, next))
  return { config, doc, node: last.node, write }
}

function topSite(ctx: InputContext, field: FieldConfig, node: number): RichSite {
  const doc = getLocalizedEditValue(ctx.values[field.name], field.localized, ctx.locale)
  return { config: field, doc, node, write: (next) => setLocalizedFieldValue(ctx.values[field.name], field.localized, ctx.locale, next) }
}

function locateInDocument(ctx: InputContext, field: FieldConfig, path: BlockPath): Located | null {
  const site = richSiteOf(ctx, field, path)
  const entry = site === null ? null : blockNodeAt(site.doc, site.node)
  if (site === null || entry === null) return null
  const replace = (next: BlockEntry): unknown => {
    const written = withBlockNodeAt(site.doc, site.node, next)
    return written === null ? null : site.write(written)
  }
  return { entry, blockTypes: blockTypesOf(site.config.options), replace }
}

/** The block `path` names inside `field`: in a blocks field, or in the document of a rich text field (itself, or one inside a block). A node step first with steps after it is not reachable. */
export function locateBlock(ctx: InputContext, field: FieldConfig, path: BlockPath): Located | null {
  const last = path[path.length - 1]
  if (last === undefined) return null
  if (isNodeStep(last)) return locateInDocument(ctx, field, path)
  return field.widget === "blocks" && !path.some(isNodeStep) ? locateInBlocks(ctx, field, path) : null
}

/** The change typing into one of a block's own fields makes, or null when the block, field or value is not acceptable. */
function blockInput(ctx: InputContext, field: FieldConfig, target: { path: BlockPath; sub: string; value: FieldInputMessage["value"] }): InputChange | null {
  const located = locateBlock(ctx, field, target.path)
  const config = blockTypeNamed(located?.blockTypes ?? [], located?.entry.type)?.fields.find((f) => f.name === target.sub)
  if (located === null || config === undefined) return null
  const value = acceptedValue(config, target.value)
  if (value === null) return null
  const next = located.replace(blockWithField(located.entry, { name: target.sub, config, locale: ctx.locale }, value))
  return next === null ? null : { field: field.name, value: next }
}

/**
 * The write a `field-input` message asks for, or null when it is refused: a field the form does not
 * have, a hidden or read-only one, a path without its sub-field (or the reverse), a string for a
 * field that is not plain text, a document for one that is not rich text, or a document that is not
 * a Lexical root or is too large. Localized fields are written under the locale being edited.
 */
export function inputChange(ctx: InputContext, message: FieldInputMessage): InputChange | null {
  const field = ctx.fields.find((f) => f.name === message.field)
  if (field === undefined || (message.path === undefined) !== (message.sub === undefined)) return null
  if (message.path !== undefined && message.sub !== undefined) return blockInput(ctx, field, { path: message.path, sub: message.sub, value: message.value })
  const value = acceptedValue(field, message.value)
  if (value === null) return null
  return { field: field.name, value: setLocalizedFieldValue(ctx.values[field.name], field.localized, ctx.locale, value) }
}
