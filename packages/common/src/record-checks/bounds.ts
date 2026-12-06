import type { ModelFieldValidation } from "../model-details.js"
import { lengthOf } from "./measure.js"

/**
 * Every bound this module enforces. Tied to the document's type by the assertion below, so a bound
 * added to `ModelFieldValidation` fails the build until it is listed here, and listing it without
 * enforcing it fails the tests.
 */
export const MEASURES = ["maxLength", "minLength", "maxItems", "minItems", "min", "max"] as const

// Compile-time only: no bound exists in the document's type that is missing from the list above.
type UnhandledMeasure = Exclude<keyof ModelFieldValidation, (typeof MEASURES)[number]>
const _everyMeasureIsHandled: UnhandledMeasure extends never ? true : never = true
void _everyMeasureIsHandled

/** A count and its unit, agreeing: "1 item", "3 items". */
function countOf(count: number, singular: string): string {
  return `${count} ${count === 1 ? singular : `${singular}s`}`
}

function lengthMessage(rules: ModelFieldValidation, value: unknown): string | null {
  const length = lengthOf(value)
  if (length === undefined) return null
  if (rules.maxLength !== undefined && length > rules.maxLength) {
    return `must be ${countOf(rules.maxLength, "character")} or fewer (currently ${length})`
  }
  // An empty string reaches the API as NULL, and a CHECK against NULL passes, so a blank optional
  // field is absent rather than short. Requiredness is a separate rule this does not police.
  if (rules.minLength !== undefined && length > 0 && length < rules.minLength) {
    return `must be at least ${countOf(rules.minLength, "character")} (currently ${length})`
  }
  return null
}

function itemsMessage(rules: ModelFieldValidation, value: unknown): string | null {
  if (!Array.isArray(value)) return null
  const { length } = value
  if (rules.maxItems !== undefined && length > rules.maxItems) {
    return `must have ${countOf(rules.maxItems, "item")} or fewer (currently ${length})`
  }
  if (rules.minItems !== undefined && length < rules.minItems) {
    return `must have at least ${countOf(rules.minItems, "item")} (currently ${length})`
  }
  return null
}

/** Comparable form of a range bound and a value: a number, or a timestamp for a temporal bound. */
function comparable(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined
  if (typeof value === "string") {
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? undefined : parsed
  }
  return undefined
}

function rangeMessage(rules: ModelFieldValidation, value: unknown): string | null {
  const actual = comparable(value)
  if (actual === undefined) return null
  for (const [bound, breaks, word] of [
    [rules.min, (a: number, b: number) => a < b, "or more"],
    [rules.max, (a: number, b: number) => a > b, "or less"],
  ] as const) {
    if (bound === undefined) continue
    const limit = comparable(bound)
    // A numeric bound against a date value, or the reverse, is not comparable.
    if (limit === undefined || typeof bound !== typeof value) continue
    if (breaks(actual, limit)) return `must be ${bound} ${word}`
  }
  return null
}

/** How one value breaks the field's declared bounds, or null when it does not. */
export function boundsMessage(rules: ModelFieldValidation, value: unknown): string | null {
  return lengthMessage(rules, value) ?? itemsMessage(rules, value) ?? rangeMessage(rules, value)
}
