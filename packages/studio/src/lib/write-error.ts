import type { FieldConfig } from "../config.js"
import { explainRefusal, fieldErrorOf, type RefusalInput } from "./database-refusal.js"
import type { ModelConstraint } from "./evaluate-constraint.js"
import type { LinkFailure } from "./junction-links.js"
import { describeViolations, validateRecord, violationFieldErrors } from "./validate-record.js"

/**
 * A save the form or the server refused, reported in the banner and, where the answer allows,
 * under the input it is about. Shared by every editor that saves (the record editor, the globals
 * editor and the data browser), so a refusal reads the same in each. What a refusal says is
 * `database-refusal.ts`'s; this is where it goes.
 */

/** Where a refused save is reported: the banner, its details toggle, and the input it names. */
export interface RefusalReport {
  setError: (message: string | null) => void
  setFieldErrors: (errors: Record<string, string>) => void
  /** The server's own text, behind the banner's details toggle. */
  setDetails: (details: string | null) => void
}

/** Clear the last refusal before another try. */
export function clearRefusal(report: RefusalReport): void {
  report.setError(null)
  report.setDetails(null)
  report.setFieldErrors({})
}

/** Report a refused write in the banner, and under the input it is about when that is known. */
export function reportRefusal(
  report: RefusalReport,
  error: RefusalInput,
  fields: readonly FieldConfig[],
  values: Record<string, unknown>,
): void {
  const explained = explainRefusal(error, fields, values)
  report.setError(explained.banner)
  report.setDetails(explained.details)
  report.setFieldErrors(fieldErrorOf(explained))
}

/** `text` ending in a full stop, so two refusals read as two sentences. */
function sentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`
}

/** Link failures in an editor's words: the banner, the server's text, and the message under each field. */
export interface LinkReport {
  banner: string
  details: string | null
  fieldErrors: Record<string, string>
}

function linkWords(failure: LinkFailure, said: string): { banner: string; field: string } {
  if (failure.stage === "read") {
    return { banner: `${failure.field.label} could not be read. ${said}`, field: `Could not be read. ${said}` }
  }
  return {
    banner: `${failure.field.label} did not save. ${said} The record itself saved. Save again to retry.`,
    field: `Did not save. ${said} Save again to retry.`,
  }
}

/**
 * Many-to-many links that could not be read or written, in words.
 *
 * A failed write happens after the record itself saved, so the words say so: the record is kept and
 * only the links are to try again. The server's own text is kept for the details toggle.
 */
function explainLinkFailures(failures: readonly LinkFailure[]): LinkReport {
  const explained = failures.map((f) => {
    const said = explainRefusal(f.error, [], {})
    return { f, said, words: linkWords(f, sentence(said.banner)) }
  })
  return {
    banner: explained.map(({ words }) => words.banner).join(" "),
    details: explained.map(({ said }) => said.details).find((d) => d !== null) ?? null,
    fieldErrors: Object.fromEntries(explained.map(({ f, words }) => [f.field.name, words.field])),
  }
}

/**
 * Report link failures in the banner, its details toggle, and under each field they are about.
 * Answers what it reported, or null when there was nothing to report.
 */
export function reportLinkFailures(report: RefusalReport, failures: readonly LinkFailure[]): LinkReport | null {
  if (failures.length === 0) return null
  const explained = explainLinkFailures(failures)
  report.setError(explained.banner)
  report.setDetails(explained.details)
  report.setFieldErrors(explained.fieldErrors)
  return explained
}

/** The form's own checks before a write, reported where each belongs; true when the form passes them. */
export function passesChecks(
  report: RefusalReport,
  fields: readonly FieldConfig[],
  values: Record<string, unknown>,
  constraints: readonly ModelConstraint[] = [],
): boolean {
  const violations = validateRecord(fields, values, constraints)
  if (violations.length === 0) return true
  report.setError(describeViolations(violations))
  report.setDetails(null)
  report.setFieldErrors(violationFieldErrors(fields, violations))
  return false
}
