import { SupatypeError } from "./errors.js"

/** How a write to a versioned model bumps its label. A model's first version is always `1.0.0`. */
export type VersionBump = "major" | "minor" | "patch"

/**
 * What a write to a versioned model says about the version it makes: how to bump the label (`patch`
 * when left out), what changed, and the version the caller read, which the write is refused against
 * if the record has moved on. A model that keeps no labels or aggregate versions ignores all three.
 */
export interface VersionOptions {
  bump?: VersionBump | undefined
  /** At most 2000 characters. On a plain write it travels in a header, so it must be one line of Latin-1 text. */
  summary?: string | undefined
  /** The label (`"1.0.1"`) of a labelled model, or the integer version of one that keeps none. */
  expected?: string | number | undefined
}

/** The longest summary the database takes. */
export const MAX_SUMMARY_LENGTH = 2000

/** The three settings as the nested route's body names them. */
export interface VersionBodyFields {
  version_bump?: VersionBump
  change_summary?: string
  expected_version?: string
}

/** The version options as the nested route's body fields, leaving out what was not given. */
export function versionBodyFields(options: VersionOptions | undefined): VersionBodyFields {
  if (options === undefined) return {}
  return {
    ...(options.bump !== undefined && { version_bump: options.bump }),
    ...(options.summary !== undefined && { change_summary: options.summary }),
    ...(options.expected !== undefined && { expected_version: String(options.expected) }),
  }
}

/** Whether `text` can be an HTTP header value: one line of Latin-1. */
function fitsAHeader(text: string): boolean {
  return /^[\t\x20-\x7e\x80-\xff]*$/.test(text)
}

/** Why a summary cannot travel in a header, or null when it can. */
export function summaryRefusal(summary: string): SupatypeError | null {
  if (summary.length > MAX_SUMMARY_LENGTH) {
    return new SupatypeError({ message: `The change summary is ${summary.length} characters; the most is ${MAX_SUMMARY_LENGTH}.` })
  }
  if (fitsAHeader(summary)) return null
  const message = "The change summary of a plain write travels in a header, so it must be one line of Latin-1 text. Use supatype.nested() to send any other text."
  return new SupatypeError({ message })
}

/** The headers a plain write sends for these options, which PostgREST hands the database. */
export function versionHeaders(options: VersionOptions): Record<string, string> {
  return {
    ...(options.bump !== undefined && { "Supatype-Version-Bump": options.bump }),
    ...(options.summary !== undefined && { "Supatype-Change-Summary": options.summary }),
    ...(options.expected !== undefined && { "Supatype-Expected-Version": String(options.expected) }),
  }
}
