/**
 * The words `supatype site rebuilds` and `site rebuild` print for Supatype Cloud builds: one line
 * per build, status meanings and a short log tail for failures.
 */
import type { SiteBuildRow, SiteBuildStatus } from "@supatype/shared"

const STATUS_WORDS: Record<SiteBuildStatus, string> = {
  queued: "waiting for a build worker",
  running: "building",
  succeeded: "built and deployed",
  failed: "build failed",
  cancelled: "build cancelled",
  superseded: "replaced by a newer build",
}

/** What a build status means, in words. */
export function buildStatusWords(status: SiteBuildStatus): string {
  return STATUS_WORDS[status]
}

function shortSha(row: SiteBuildRow): string {
  return row.sourceSha256 === undefined ? "" : row.sourceSha256.slice(0, 8)
}

function buildDetail(row: SiteBuildRow): string {
  if (row.status === "succeeded" && row.deploymentVersion != null) return `deployed ${row.deploymentVersion}`
  if (row.durationSeconds != null) return `${buildStatusWords(row.status)} in ${row.durationSeconds}s`
  return buildStatusWords(row.status)
}

/** One line: id, status, when, source hash and what happened. */
export function buildLine(row: SiteBuildRow): string {
  const at = row.startedAt ?? row.createdAt ?? ""
  const failure = row.status === "failed" && row.error != null ? ` (${row.error})` : ""
  return [row.id.slice(0, 8), row.status.padEnd(10), at, shortSha(row), `${buildDetail(row)}${failure}`]
    .filter((part) => part !== "")
    .join("  ")
}

/** The last non-empty log lines of a failed build, bounded so a terminal is not flooded. */
export function buildLogTail(row: SiteBuildRow, maxLines = 5): string[] {
  if (row.log == null || row.log === "") return []
  return row.log
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== "")
    .slice(-maxLines)
}
