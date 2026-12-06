/**
 * The checks a record gets before it is sent: the bounds each field declares, and input an
 * input could not read. Pure functions of the model details document and the values, with no
 * React and nothing from the analytics helpers, so every framework package can use them.
 *
 * Every bound is one the database also holds as a `CHECK`, so a pass cannot green-light a write the
 * server would refuse; the check only changes which words the person reads.
 */

import type { ModelFieldDetails } from "../model-details.js"
import { boundsMessage } from "./bounds.js"
import { isJsonObject } from "./measure.js"
import { widgetInputMessage } from "./widget-input.js"

// The bounds are listed here so a test can tie them to the document's type: every one is enforced.
export { MEASURES } from "./bounds.js"
// What an input needs to read and write a duration or a point, owned here so every framework shares
// one copy.
export { durationMsOf, formatDuration, parseDuration, type ParsedDuration } from "./duration.js"
export {
  checkLatLng, decodeEwkbPoint, formatGeoPoint, geoPointOf, inRange, isLatLngDraft, toEwkt,
  type CheckedPoint, type LatLng, type LatLngDraft,
} from "./geo-point.js"
export { isJsonObject, lengthOf } from "./measure.js"

export interface FieldViolation {
  field: string
  label: string
  message: string
  /** Which translation breached, for a localised field. Absent when the field is not translated. */
  locale?: string
}

/**
 * Every value a field holds, paired with the locale it belongs to. The locale travels with the
 * value because the message needs it: on a five-locale model, "must be 120 characters or fewer"
 * leaves the author opening each translation to find which one is long.
 */
function valuesToCheck(raw: unknown, localized: boolean): Array<[string | null, unknown]> {
  if (!localized || !isJsonObject(raw)) return [[null, raw]]
  return Object.entries(raw)
}

/** The first breach in one field, or null. */
function violationIn(field: ModelFieldDetails, values: Record<string, unknown>): FieldViolation | null {
  const rules = field.validation ?? {}
  for (const [locale, value] of valuesToCheck(values[field.name], field.localized)) {
    const message = widgetInputMessage(field, value) ?? boundsMessage(rules, value)
    if (message !== null) {
      return { field: field.name, label: field.label, message, ...(locale !== null && { locale }) }
    }
  }
  return null
}

/** The record's breaches of the bounds declared on its fields. Read-only fields are not checked. */
export function validateRecord(fields: readonly ModelFieldDetails[], values: Record<string, unknown>): FieldViolation[] {
  const violations: FieldViolation[] = []
  for (const field of fields) {
    if (field.readOnly) continue
    const found = violationIn(field, values)
    if (found !== null) violations.push(found)
  }
  return violations
}

/** One line for a form's message. */
export function describeViolations(violations: readonly FieldViolation[]): string {
  return violations
    .map((v) => (v.locale ? `${v.label} (${v.locale}) ${v.message}` : `${v.label} ${v.message}`))
    .join("; ")
}

/** Each violation's message, keyed by the input it goes under. A violation naming no field of `fields` is left out. */
export function violationFieldErrors(fields: readonly ModelFieldDetails[], violations: readonly FieldViolation[]): Record<string, string> {
  return Object.fromEntries(
    violations
      .filter((v) => fields.some((f) => f.name === v.field))
      .map((v) => [v.field, v.locale ? `(${v.locale}) ${v.message}` : v.message]),
  )
}
