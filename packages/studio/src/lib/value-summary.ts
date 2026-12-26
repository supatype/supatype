import { toBlockEntry } from "@supatype/types/lexical"
import type { BlockTypeConfig, FieldConfig } from "../config.js"
import { blockEntriesOf, blockTypeNamed, type BlockEntry } from "./block-ops.js"
import { blockSummary } from "./block-preview.js"
import { isJsonObject } from "./json.js"
import { getLocalizedFieldValue, lexicalPlainText, type LocalePair } from "./localized-field.js"
import { readRichText } from "./rich-text-summary.js"

/** The kinds of stored value that read better as a summary than as JSON. */
export type SummaryKind = "richtext" | "blocks"

/** One block as a person names it: its type's label, and the title its preview hint finds. */
export interface BlockLine {
  type: string
  label: string
  title: string | null
}

/** A rich text document as its words and the blocks inside it. */
interface RichTextView {
  text: string
  blocks: BlockLine[]
}

/** True for a block as it was stored: a type name and an object of fields, not ones `toBlockEntry` had to fill in. */
function isStoredBlock(raw: unknown): boolean {
  return isJsonObject(raw) && typeof raw["type"] === "string" && toBlockEntry(raw)?.data === raw["data"]
}

function isBlockArray(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every(isStoredBlock)
}

/** The kind `value` is, by what the field says it is when known and by its shape when not; null for anything else. */
export function summaryKind(value: unknown, field?: FieldConfig): SummaryKind | null {
  if (readRichText(value) !== null && field?.widget !== "blocks") return "richtext"
  if (isBlockArray(value) && field?.widget !== "richtext") return "blocks"
  return null
}

/** The value `field` holds in the language being read, falling back to the default language's. */
export function readableValue(raw: unknown, field: FieldConfig | undefined, locale: LocalePair): unknown {
  return getLocalizedFieldValue(raw, field?.localized === true, locale.current, locale.default)
}

/** `entry` as a line, its title read from the preview hint on its type. */
function blockLine(entry: BlockEntry, types: readonly BlockTypeConfig[], locale: LocalePair): BlockLine {
  const type = blockTypeNamed(types, entry.type)
  const title = blockSummary(entry, type, locale.current, locale.default).title ?? null
  return { type: entry.type, label: type?.label ?? entry.type, title }
}

/** The lines of a stored blocks value, in order. */
export function blockLines(value: unknown, types: readonly BlockTypeConfig[], locale: LocalePair): BlockLine[] {
  return blockEntriesOf(value).map((entry) => blockLine(entry, types, locale))
}

/** A stored rich text document as its words and one line per block; null for any other value. */
export function richTextView(value: unknown, types: readonly BlockTypeConfig[], locale: LocalePair): RichTextView | null {
  const reading = readRichText(value)
  if (reading === null) return null
  return { text: reading.text, blocks: reading.blocks.map((entry) => blockLine(entry, types, locale)) }
}

/** What changed in one field of a block, both sides as text. */
export interface FieldTextChange {
  field: string
  from: string
  to: string
}

/** A block in a comparison: what became of it between two versions. */
export type BlockChange =
  | { status: "same"; block: BlockLine; to: number }
  | { status: "added"; block: BlockLine; to: number }
  | { status: "removed"; block: BlockLine; from: number }
  | { status: "moved"; block: BlockLine; from: number; to: number }
  | { status: "changed"; block: BlockLine; from: number; to: number; fields: FieldTextChange[] }

/** The text a value shows in a comparison: its words for text and rich text, a dash for none, JSON cut short for the rest. */
function textOfValue(value: unknown): string {
  if (value === null || value === undefined) return "-"
  if (typeof value === "string") return value
  if (readRichText(value) !== null) return lexicalPlainText(value)
  return JSON.stringify(value).slice(0, 120)
}

const keyOf = (entry: BlockEntry): string => JSON.stringify([entry.type, entry.data])

/** Index pairs `[before, after]` of the longest run of blocks equal in both, in order. */
function commonPairs(before: readonly string[], after: readonly string[]): Array<[number, number]> {
  const table = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0))
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      table[i]![j] = before[i] === after[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!)
    }
  }
  const pairs: Array<[number, number]> = []
  let i = 0
  let j = 0
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) { pairs.push([i, j]); i++; j++ }
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) i++
    else j++
  }
  return pairs
}

/** The fields whose value differs between two blocks of one type, each as text, labelled by the type's field. */
function fieldChanges(from: BlockEntry, to: BlockEntry, type: BlockTypeConfig | undefined): FieldTextChange[] {
  const names = [...new Set([...Object.keys(from.data), ...Object.keys(to.data)])]
  return names
    .filter((name) => JSON.stringify(from.data[name]) !== JSON.stringify(to.data[name]))
    .map((name) => ({
      field: type?.fields.find((f) => f.name === name)?.label ?? name,
      from: textOfValue(from.data[name]),
      to: textOfValue(to.data[name]),
    }))
}

/** What became of each block of `after`, then each of `before` that is gone: unchanged, moved, edited in place, added or removed. */
export function diffBlocks(before: readonly BlockEntry[], after: readonly BlockEntry[], types: readonly BlockTypeConfig[], locale: LocalePair): BlockChange[] {
  const beforeKeys = before.map(keyOf)
  const afterKeys = after.map(keyOf)
  const kept = new Map(commonPairs(beforeKeys, afterKeys).map(([b, a]) => [a, b]))
  const used = new Set(kept.values())
  const line = (entry: BlockEntry): BlockLine => blockLine(entry, types, locale)
  const pairMoved = (a: number): number => before.findIndex((_, b) => !used.has(b) && beforeKeys[b] === afterKeys[a])
  const pairEdited = (a: number): number => before.findIndex((entry, b) => !used.has(b) && entry.type === after[a]!.type)
  const changes: BlockChange[] = []
  after.forEach((entry, a) => {
    const same = kept.get(a)
    if (same !== undefined) { changes.push({ status: "same", block: line(entry), to: a }); return }
    const moved = pairMoved(a)
    if (moved >= 0) { used.add(moved); changes.push({ status: "moved", block: line(entry), from: moved, to: a }); return }
    const edited = pairEdited(a)
    if (edited < 0) { changes.push({ status: "added", block: line(entry), to: a }); return }
    used.add(edited)
    const type = blockTypeNamed(types, entry.type)
    changes.push({ status: "changed", block: line(entry), from: edited, to: a, fields: fieldChanges(before[edited]!, entry, type) })
  })
  before.forEach((entry, b) => { if (!used.has(b)) changes.push({ status: "removed", block: line(entry), from: b }) })
  return changes
}

/** A rich text field compared: whether its words changed, and what became of its blocks. */
export interface RichTextChange {
  text: { from: string; to: string } | null
  blocks: BlockChange[]
}

/** Two stored rich text documents compared; null when either is not one (an empty side, as no document, counts as one with nothing). */
export function diffRichText(before: unknown, after: unknown, types: readonly BlockTypeConfig[], locale: LocalePair): RichTextChange | null {
  const from = before === null || before === undefined ? null : readRichText(before)
  const to = after === null || after === undefined ? null : readRichText(after)
  if ((from === null && before != null) || (to === null && after != null)) return null
  const fromText = from?.text ?? ""
  const toText = to?.text ?? ""
  const blocks = diffBlocks(from?.blocks ?? [], to?.blocks ?? [], types, locale)
  return { text: fromText === toText ? null : { from: fromText, to: toText }, blocks }
}
