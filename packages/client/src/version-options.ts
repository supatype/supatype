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
  /** At most 2000 characters, any text. On a plain write it travels in a header as base64 of its UTF-8 bytes; the client encodes it. */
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

/** Why a summary cannot be sent, or null when it can: only its length is limited. */
export function summaryRefusal(summary: string): SupatypeError | null {
  if (summary.length <= MAX_SUMMARY_LENGTH) return null
  return new SupatypeError({ message: `The change summary is ${summary.length} characters; the most is ${MAX_SUMMARY_LENGTH}.` })
}

/**
 * The summary as a header carries it: base64 of its UTF-8 bytes, since a header value cannot hold line
 * breaks or most non-Latin text. Built on `TextEncoder` and `btoa`, which a browser and Node both have.
 */
export function encodeSummary(summary: string): string {
  const bytes = new TextEncoder().encode(summary)
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/** The headers a plain write sends for these options, which PostgREST hands the database. */
export function versionHeaders(options: VersionOptions): Record<string, string> {
  return {
    ...(options.bump !== undefined && { "Supatype-Version-Bump": options.bump }),
    ...(options.summary !== undefined && { "Supatype-Change-Summary": encodeSummary(options.summary) }),
    ...(options.expected !== undefined && { "Supatype-Expected-Version": String(options.expected) }),
  }
}
