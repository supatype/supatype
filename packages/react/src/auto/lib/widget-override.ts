import type { ModelFieldDetails, ModelFieldWidget } from "@supatype/common/model-details"

/**
 * Which input kind may draw a field made for another. Only pairs where the target input reads the
 * source's value as it is and writes back what was typed, nothing more, are allowed; the rest would
 * change a saved value on the first keystroke or on open.
 *
 * - One-line text kinds draw each other, and a long text box. Their value has no line breaks to lose.
 * - Long text (`textarea`) and `xml` hold line breaks, which a one-line box strips as it is typed in,
 *   so they are drawn only as long text (an `xml` field as `textarea`, and not the other way: the
 *   XML editor writes an empty string where a text box writes nothing).
 * - A colour box reads hex only, and a slug box follows another field on a new record and
 *   overwrites its value, so neither is a target for any field but their own.
 * - `select` draws a field that lists values, and a one-line field may be drawn as one.
 */
const ONE_LINE: readonly ModelFieldWidget[] = ["text", "email", "url", "uuid", "slug", "color", "select"]
const ONE_LINE_TARGETS: readonly ModelFieldWidget[] = ["text", "email", "url", "uuid", "select", "textarea"]

function allowedTargets(source: ModelFieldWidget): readonly ModelFieldWidget[] {
  if (source === "xml") return ["textarea"]
  return ONE_LINE.includes(source) ? ONE_LINE_TARGETS : []
}

/** Why `widget` cannot hold `field`'s value, or null when it can. */
function refusalOf(field: ModelFieldDetails, widget: ModelFieldWidget): string | null {
  if (!allowedTargets(field.widget).includes(widget)) {
    return `a ${field.widget} field holds a value the ${widget} input cannot read or write as it is`
  }
  if (widget === "select" && (field.options?.values ?? []).length === 0) return "the field lists no values to choose from"
  return null
}

/** The inputs with one text box (or one list) to draw a prefix and a suffix beside. */
const AFFIX_KINDS: readonly ModelFieldWidget[] = [
  "text", "textarea", "email", "url", "uuid", "number", "date", "datetime", "select", "slug", "derivedText", "color", "currency", "duration",
]

/** Throws when a prefix or suffix is asked of a field whose input has no single box to put it beside. */
export function assertAffixes(field: ModelFieldDetails, affixes: { prefix?: string | undefined; suffix?: string | undefined }): void {
  if (affixes.prefix === undefined && affixes.suffix === undefined) return
  if (AFFIX_KINDS.includes(field.widget)) return
  throw new Error(`AutoInput: field "${field.name}" is drawn as a ${field.widget} input, which cannot show a prefix or suffix.`)
}

/**
 * The field as it is drawn when an app picks the input kind. A kind that cannot hold the field's
 * value throws, naming both, rather than drawing a box that would damage what it saves: the model
 * details are only known when the form is drawn, so the types cannot tell.
 */
export function withWidget(field: ModelFieldDetails, widget: ModelFieldWidget | undefined): ModelFieldDetails {
  if (widget === undefined || widget === field.widget) return field
  const refusal = refusalOf(field, widget)
  if (refusal !== null) throw new Error(`AutoInput: field "${field.name}" cannot be drawn as "${widget}": ${refusal}.`)
  return { ...field, widget }
}
