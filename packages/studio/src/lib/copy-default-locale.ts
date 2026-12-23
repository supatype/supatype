import type { FieldConfig } from "../config.js"
import { isJsonObject } from "./json.js"
import { getLocalizedEditValue, setLocalizedFieldValue } from "./localized-field.js"
import { isEmptyRichText } from "./rich-text-summary.js"

/** The language being edited and the one the project writes first. */
export interface LocalePair {
  current: string
  default: string
}

/** What copying the default language does to one set of values. */
export interface LocaleCopy {
  /** The values with every copyable field's current-language value replaced by the default's. */
  data: Record<string, unknown>
  /** The labels of fields that already hold a different, non-empty value, which the copy would replace. */
  overwrites: string[]
  /** How many fields the copy changes. */
  changed: number
}

/** True when a field's value in one language says nothing: nothing, blank text, no items, an empty document. */
export function isEmptyValue(value: unknown): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === "string") return value.trim() === ""
  if (Array.isArray(value)) return value.length === 0
  if (isJsonObject(value)) return Object.keys(value).length === 0 || isEmptyRichText(value)
  return false
}

/** True when the copy may offer itself: more than one language, and one that is not the default is being edited. */
export function canCopyDefault(locales: readonly unknown[], pair: LocalePair): boolean {
  return locales.length > 1 && pair.current !== pair.default
}

function isCopyable(field: FieldConfig): boolean {
  return field.localized && field.readOnly !== true && field.hidden !== true
}

/** A copy that shares nothing with the source, so editing one language never edits the other. */
function cloneValue(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown
}

/**
 * `data` with the default language's value copied into the current language, for every localised
 * field of `fields` that has one. A field the default language leaves empty is left alone, and so
 * is one whose two values already match. Pure: nothing is written, the caller decides what to do
 * with `overwrites`.
 */
export function copyDefaultLocale(fields: readonly FieldConfig[], data: Record<string, unknown>, pair: LocalePair): LocaleCopy {
  const next = { ...data }
  const overwrites: string[] = []
  let changed = 0
  for (const field of fields.filter(isCopyable)) {
    const source = getLocalizedEditValue(data[field.name], true, pair.default)
    const existing = getLocalizedEditValue(data[field.name], true, pair.current)
    if (isEmptyValue(source) || JSON.stringify(source) === JSON.stringify(existing)) continue
    next[field.name] = setLocalizedFieldValue(data[field.name], true, pair.current, cloneValue(source))
    changed += 1
    if (!isEmptyValue(existing)) overwrites.push(field.label)
  }
  return { data: next, overwrites, changed }
}

/** The names of the fields whose value differs between `before` and `after`. */
export function changedFieldNames(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return Object.keys(after).filter((name) => before[name] !== after[name])
}
