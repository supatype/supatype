import type { BlockTypeConfig, PatternConfig } from "../config.js"
import { blockTypeNamed, type BlockEntry } from "./block-ops.js"
import { isJsonObject } from "./json.js"
import { setLocalizedFieldValue } from "./localized-field.js"

/** The patterns offered on `modelName`'s blocks field `field`: those that target it, or target nothing and fit it. */
export function patternsForField(
  patterns: readonly PatternConfig[],
  modelName: string | null,
  fieldName: string,
  blockTypes: readonly BlockTypeConfig[],
): PatternConfig[] {
  const allowed = new Set(blockTypes.map((bt) => bt.name))
  return patterns.filter((pattern) => {
    if (!pattern.blocks.every((block) => allowed.has(block.type))) return false
    const targets = pattern.fields
    if (targets === undefined || targets.length === 0) return true
    return modelName !== null && targets.includes(`${modelName}.${fieldName}`)
  })
}

/** True when `value` is a Lexical document itself rather than a map of language to document. */
function isLexicalDocument(value: unknown): boolean {
  return isJsonObject(value) && "root" in value
}

/**
 * A translated field's value from what a pattern holds for it. Plain text (or one document) fills
 * the default language only, so the other languages fall back as they do for any untranslated
 * field. A map of language to text is the author saying which languages to fill, and is used as given.
 */
function seededValue(value: unknown, defaultLocale: string): unknown {
  if (isJsonObject(value) && !isLexicalDocument(value)) return value
  return setLocalizedFieldValue(undefined, true, defaultLocale, value)
}

/** `data` with each field `type` declares as translated seeded from the pattern's text. */
function seededData(data: Record<string, unknown>, type: BlockTypeConfig | undefined, defaultLocale: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(data)) {
    const localized = type?.fields.find((f) => f.name === name)?.localized === true
    out[name] = localized ? seededValue(value, defaultLocale) : value
  }
  return out
}

/**
 * The blocks a pattern inserts: a deep copy, so editing the inserted blocks never edits the
 * pattern, with each translated field of a shared-structure field seeded for the default language.
 * A field of a separate-structure `Localized<Blocks<>>` is not translated inside the block, so
 * its values go in as the pattern gives them, into the one language's array.
 */
export function seedPattern(pattern: PatternConfig, blockTypes: readonly BlockTypeConfig[], defaultLocale: string): BlockEntry[] {
  return pattern.blocks.map((block) => {
    const copy = structuredClone(block.data)
    const type = blockTypeNamed(blockTypes, block.type)
    return { type: block.type, data: seededData(copy, type, defaultLocale) }
  })
}
