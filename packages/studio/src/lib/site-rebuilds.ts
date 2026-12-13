import type { SupatypeClient } from "@supatype/client"
import {
  isFinalSiteRebuild,
  isSiteRebuildListing,
  isSiteRebuildRow,
  type SiteRebuildListing,
  type SiteRebuildRow,
  type SiteRebuildStatus,
} from "@supatype/shared"
import { functionsAdminError, adminFetch } from "./functions-admin.js"
import { isShape, readJson } from "./json.js"
import type { BadgeVariant } from "../components/ui.js"

/**
 * What the content rebuilds card reads and does, wherever the routes are. Self-host Studio calls the
 * project server's own routes (`clientSiteRebuildsApi`); Cloud's calls its control plane, which proxies
 * to the same server, and hands the card its own `SiteRebuildsApi`.
 */
export interface SiteRebuildsApi {
  /** The trigger's state and its newest rebuilds. */
  list(): Promise<SiteRebuildListing>
  /** Rebuild now: the pending row fires without waiting for quiet. */
  rebuildNow(): Promise<SiteRebuildRow>
}

/** How many rebuilds the card lists. */
export const REBUILDS_SHOWN = 10

const isRowAnswer = isShape({ data: isSiteRebuildRow })
const isListingAnswer = isShape({ data: isSiteRebuildListing })

/** The server's routes, as the signed-in user: `/admin/site-rebuilds` on the project gateway. */
export function clientSiteRebuildsApi(client: SupatypeClient): SiteRebuildsApi {
  return {
    async list() {
      const res = await adminFetch(client, "/admin", `/site-rebuilds?limit=${REBUILDS_SHOWN}`)
      if (!res.ok) throw await functionsAdminError(res, "Could not list rebuilds")
      return (await readJson(res, isListingAnswer)).data
    },
    async rebuildNow() {
      const res = await adminFetch(client, "/admin", "/site-rebuilds", { method: "POST", body: "{}" })
      if (!res.ok) throw await functionsAdminError(res, "Could not start a rebuild")
      return (await readJson(res, isRowAnswer)).data
    },
  }
}

/** The badge colour each status takes. */
export const REBUILD_STATUS_VARIANT: Record<SiteRebuildStatus, BadgeVariant> = {
  pending: "blue",
  sending: "blue",
  sent: "yellow",
  deployed: "green",
  failed: "red",
  no_deploy: "red",
  superseded: "outline",
}

/** What a status means for the person waiting, in a few words. */
export const REBUILD_STATUS_LABEL: Record<SiteRebuildStatus, string> = {
  pending: "Waiting for edits to settle",
  sending: "Asking your build to start",
  sent: "Build requested, waiting for its deploy",
  deployed: "Deployed",
  failed: "Your build target refused the request",
  no_deploy: "Requested, but no deploy arrived",
  superseded: "Replaced by a newer rebuild",
}

/** Whether any listed rebuild can still change, so the card keeps reading. */
export function hasOpenRebuild(rebuilds: readonly SiteRebuildRow[]): boolean {
  return rebuilds.some((row) => !isFinalSiteRebuild(row.status))
}

/** `Post +3 ~1`: each model's inserts, updates and deletes since the last request, a zero left out. */
export function changesText(row: SiteRebuildRow): string {
  const parts = Object.entries(row.changes).map(([model, change]) => {
    const counts = [change.insert > 0 && `+${change.insert}`, change.update > 0 && `~${change.update}`, change.delete > 0 && `-${change.delete}`]
    return [model, ...counts.filter((count): count is string => count !== false)].join(" ")
  })
  if (parts.length > 0) return parts.join(", ")
  return row.reason === "manual" ? "Requested by hand" : row.reason === "scheduled" ? "A post became visible" : "No changes"
}
