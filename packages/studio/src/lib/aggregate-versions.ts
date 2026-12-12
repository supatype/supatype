import {
  isVersionConflict,
  type SupatypeClient,
  type VersionDiff,
  type VersionRef,
  type VersionSummary,
} from "@supatype/client"
import type { ModelConfig } from "../config.js"
import { isComposite } from "./record-key.js"

/**
 * The history of a model that keeps versions without drafts: read and restored through the
 * `supatype.*` version functions, which run as the caller, so the rules that govern editing a record
 * govern restoring it. A model that keeps drafts has its own snapshot table and publishing, and is
 * not read here.
 */

/** A read or a change: what it gave, or the sentence to show when it did not. */
export interface VersionResult<T> {
  data: T | null
  error: string | null
}

/** True when the model's history is read through the version functions: it keeps versions and no drafts. */
export function keepsAggregateVersions(model: ModelConfig): boolean {
  return model.versions !== null && !model.versions.drafts
}

/** Why a record cannot be named to the version functions, which take one key as text; null when it can. */
export function aggregateKeyRefusal(model: ModelConfig): string | null {
  return isComposite(model)
    ? `${model.name} has a composite key, so its version history is not available here yet.`
    : null
}

/** How a version is named: its label, else its number. */
export function versionName(version: Pick<VersionSummary, "version" | "label">): string {
  return version.label ?? `v${version.version}`
}

/** How a version is told to the server: its label when it has one, else its number. */
export function versionRefOf(version: Pick<VersionSummary, "version" | "label">): VersionRef {
  return version.label ?? version.version
}

const STALE = "This record changed since you opened its history. Reload the history and try again."

function failed<T>(error: unknown): VersionResult<T> {
  if (isVersionConflict(error)) return { data: null, error: STALE }
  return { data: null, error: error instanceof Error ? error.message : "The version call failed" }
}

/** Every version of the record, newest first. */
export async function fetchVersionList(client: SupatypeClient, model: ModelConfig, recordId: string): Promise<VersionResult<VersionSummary[]>> {
  const result = await client.versions(model.tableName).list(recordId)
  return result.error === null ? { data: result.data ?? [], error: null } : failed(result.error)
}

/** What differs between two versions of the record. */
export async function fetchVersionDiff(
  client: SupatypeClient,
  model: ModelConfig,
  recordId: string,
  range: { from: VersionRef; to: VersionRef },
): Promise<VersionResult<VersionDiff>> {
  const result = await client.versions(model.tableName).diff(recordId, range.from, range.to)
  return result.error === null ? { data: result.data, error: null } : failed(result.error)
}

/**
 * Put the record back as it was in `version`, as a new version. `expected` is the version the editor
 * saw as current: a restore made over a newer one is refused, and nothing changes.
 */
export async function restoreToVersion(
  client: SupatypeClient,
  model: ModelConfig,
  recordId: string,
  change: { version: VersionRef; expected?: VersionRef | undefined },
): Promise<{ error: string | null }> {
  const result = await client.versions(model.tableName).restore(recordId, change.version, { expected: change.expected })
  return { error: result.error === null ? null : (failed(result.error).error ?? null) }
}
