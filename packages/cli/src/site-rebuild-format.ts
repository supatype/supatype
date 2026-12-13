/**
 * The words `supatype site rebuilds` and `site rebuild` print: one line per rebuild, the trigger's
 * state, and what each status means for the person waiting on a deploy.
 */
import { siteRebuildTargetWhere, type SiteRebuildChange, type SiteRebuildRow, type SiteRebuildState, type SiteRebuildStatus } from "@supatype/shared"

const STATUS_WORDS: Record<SiteRebuildStatus, string> = {
  pending: "waiting for edits to settle",
  sending: "asking your build to start",
  sent: "build requested, waiting for its deploy",
  deployed: "deployed",
  failed: "your build target refused the request",
  no_deploy: "requested, but no deploy arrived",
  superseded: "replaced by a newer rebuild",
}

/** What a status means, in words. */
export function statusWords(status: SiteRebuildStatus): string {
  return STATUS_WORDS[status]
}

/** `Post +3 ~1 -0, Author +1`: each model's inserts, updates and deletes, a zero left out. */
export function changesSummary(changes: Readonly<Record<string, SiteRebuildChange>>): string {
  const parts = Object.entries(changes).map(([model, change]) => {
    const counts = [change.insert > 0 && `+${change.insert}`, change.update > 0 && `~${change.update}`, change.delete > 0 && `-${change.delete}`]
    return [model, ...counts.filter((count): count is string => count !== false)].join(" ")
  })
  return parts.length === 0 ? "no changes" : parts.join(", ")
}

/** The model changes, or what opened the row when it holds none (a manual press, a scheduled post). */
function reasonText(row: SiteRebuildRow): string {
  if (Object.keys(row.changes).length > 0) return changesSummary(row.changes)
  return row.reason === "manual" ? "requested by hand" : row.reason === "scheduled" ? "a post became visible" : "no changes"
}

/** One line: id, status, when, and what changed. */
export function rebuildLine(row: SiteRebuildRow): string {
  const at = row.sentAt ?? row.createdAt
  const detail = row.status === "deployed" && row.deploymentVersion !== null ? `deployed ${row.deploymentVersion}` : statusWords(row.status)
  const failure = row.status === "failed" && row.error !== null ? ` (${row.error})` : ""
  return `${row.id.slice(0, 8)}  ${row.status.padEnd(10)}  ${at}  ${reasonText(row)}  ${detail}${failure}`
}

/** The lines above the list: the target, the models watched, a pause, the limit and the next scheduled moment. */
export function stateLines(state: SiteRebuildState): string[] {
  const target = state.target
  const where = target === null ? "none (set build.rebuild.target in supatype.config.ts and push)" : `${target.kind} ${siteRebuildTargetWhere(target)}`.trim()
  const lines = [`Target: ${where}`, `Watching: ${state.watching.length === 0 ? "no model (add `site` to a model)" : state.watching.join(", ")}`]
  if (state.paused) lines.push("Paused after repeated failures. Fix the target, then run `supatype site rebuild resume`.")
  if (state.limitPerHour > 0) lines.push(`Limit: ${state.limitPerHour} rebuilds an hour. Extra changes are held, never dropped.`)
  if (state.nextVisibleAt !== null) lines.push(`Next scheduled post: ${state.nextVisibleAt}`)
  return lines
}
