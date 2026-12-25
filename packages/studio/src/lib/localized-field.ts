import { richTextHasContent } from "@supatype/types/lexical"
import type { ModelConfig } from "../config.js"
import { isJsonObject } from "./json.js"

/** The language being edited or read, and the one the project writes first. */
export interface LocalePair {
  current: string
  default: string
}

/** The project's locale codes, the default first. */
export function defaultFirstLocales(defaultLocale: string, locales: ReadonlyArray<{ code: string }>): string[] {
  return [defaultLocale, ...locales.map((l) => l.code).filter((code) => code !== defaultLocale)]
}

/** The columns a record is called by, in the order a link to it looks for one. */
const NAME_COLUMNS = ["name", "title", "email", "label"]

/**
 * What a record is called where it is linked to (Dashboard's recent list, Jump to): its first
 * naming column with text in it, in `currentLocale` falling back to `defaultLocale` for a localized
 * one. Null when none has text. `String()` of a localized title read `[object Object]`.
 */
export function recordLabel(
  row: Record<string, unknown>,
  model: Pick<ModelConfig, "fields"> | undefined,
  currentLocale: string,
  defaultLocale: string,
): string | null {
  for (const column of NAME_COLUMNS) {
    const localized = model?.fields.some((f) => f.name === column && f.localized) === true
    const value = getLocalizedFieldValue(row[column], localized, currentLocale, defaultLocale)
    if (typeof value === "string" && value.trim() !== "") return value
    if (typeof value === "number") return String(value)
  }
  return null
}

/** Resolve a localized column or sub-field for display (falls back to default locale). */
export function getLocalizedFieldValue(
  raw: unknown,
  localized: boolean,
  currentLocale: string,
  defaultLocale: string,
): unknown {
  if (!localized || !isJsonObject(raw)) return raw
  return raw[currentLocale] ?? raw[defaultLocale] ?? null
}

/** Resolve a localized value for editing, current locale only, no fallback. */
export function getLocalizedEditValue(
  raw: unknown,
  localized: boolean,
  currentLocale: string,
): unknown {
  if (!localized || !isJsonObject(raw)) return raw
  return raw[currentLocale] ?? null
}

/**
 * True when a value in one language says nothing: nothing, blank text, no items, an object with no
 * keys, or a rich text document that shows nothing. A document holding only an image, an embed or a
 * block shows something, so it is not empty.
 */
export function isEmptyLocalizedValue(value: unknown): boolean {
  if (value === null || value === undefined) return true
  if (typeof value === "string") return value.trim() === ""
  if (Array.isArray(value)) return value.length === 0
  if (isJsonObject(value)) return Object.keys(value).length === 0 || (isJsonObject(value["root"]) && !richTextHasContent(value))
  return false
}

/** Nodes that sit inside a line of text; any other node with children is a block of its own. */
const INLINE_NODES = new Set(["text", "link", "autolink", "linebreak"])

/** The words of a Lexical document or node, with a space between blocks and for a line break. */
export function lexicalPlainText(n: unknown): string {
  if (!isJsonObject(n)) return ""
  if (n["type"] === "text" && typeof n["text"] === "string") return n["text"]
  if (n["type"] === "linebreak") return " "
  const children = n["children"]
  if (Array.isArray(children)) return childrenText(children)
  const root = n["root"]
  if (root) return lexicalPlainText(root)
  return ""
}

/** Inline children run together as written; block children are separated by one space. */
function childrenText(children: unknown[]): string {
  let out = ""
  for (const child of children) {
    const text = lexicalPlainText(child)
    const inline = !isJsonObject(child) || INLINE_NODES.has(String(child["type"]))
    if (inline || out === "" || text === "") out += text
    else out += ` ${text}`
  }
  return out
}

function valueToPlaceholderText(value: unknown): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  if (typeof value === "object") {
    // A storage reference names a file, which has no text to show.
    if (isJsonObject(value) && typeof value["bucket"] === "string" && typeof value["path"] === "string") return ""
    const text = lexicalPlainText(value)
    if (text) return text
    try {
      return JSON.stringify(value)
    } catch {
      return ""
    }
  }
  return ""
}

const PLACEHOLDER_MAX_LEN = 200

function truncatePlaceholder(text: string): string {
  if (text.length <= PLACEHOLDER_MAX_LEN) return text
  return `${text.slice(0, PLACEHOLDER_MAX_LEN)}…`
}

/**
 * Default-locale text shown as a placeholder when the active locale has no translation.
 * Returns undefined when fallback is unnecessary or unavailable.
 */
export function getLocalizedFallbackPlaceholder(
  raw: unknown,
  localized: boolean,
  currentLocale: string,
  defaultLocale: string,
): string | undefined {
  if (!localized || currentLocale === defaultLocale) return undefined
  if (!isJsonObject(raw)) return undefined
  if (!isEmptyLocalizedValue(raw[currentLocale])) return undefined
  const fallback = raw[defaultLocale]
  if (isEmptyLocalizedValue(fallback)) return undefined
  const text = valueToPlaceholderText(fallback)
  if (!text) return undefined
  return truncatePlaceholder(text)
}

/** Merge a locale-specific value into a localized column or sub-field. */
export function setLocalizedFieldValue(
  raw: unknown,
  localized: boolean,
  currentLocale: string,
  value: unknown,
): unknown {
  if (!localized) return value
  const existing = isJsonObject(raw) ? raw : {}
  return { ...existing, [currentLocale]: value }
}
