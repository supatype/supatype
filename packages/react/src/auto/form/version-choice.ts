import type { VersionBump, VersionOptions } from "@supatype/client"

/** What a person chose about the version a save makes: how to bump the label, and what changed. */
export interface VersionChoice {
  /** Undefined leaves the bump to the model, which is a patch. */
  bump: VersionBump | undefined
  summary: string
}

export const NO_VERSION_CHOICE: VersionChoice = { bump: undefined, summary: "" }

/** The options a write carries: the choice and the version the app says was read, each only when given. */
export function versionOptionsOf(choice: VersionChoice, expected: string | number | undefined): VersionOptions {
  const summary = choice.summary.trim()
  return {
    ...(choice.bump !== undefined && { bump: choice.bump }),
    ...(summary !== "" && { summary }),
    ...(expected !== undefined && { expected }),
  }
}
