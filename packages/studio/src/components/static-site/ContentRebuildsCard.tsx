import React, { useCallback, useMemo, useState } from "react"
import { useAdminClient } from "../../hooks/useAdminClient.js"
import { useApiQuery } from "../../hooks/useApiQuery.js"
import { useStudioCapability } from "../../hooks/useStudioCapability.js"
import { siteRebuildOffered } from "../../lib/capability-offers.js"
import { useInterval } from "../../hooks/useTabActivity.js"
import { changesText, clientSiteRebuildsApi, hasOpenRebuild, REBUILD_STATUS_LABEL, REBUILD_STATUS_VARIANT, type SiteRebuildsApi } from "../../lib/site-rebuilds.js"
import { ErrorBanner } from "../ErrorBanner.js"
import { Badge, Button, Card, LoadingRows, Notice, Table, Td, Th } from "../ui.js"
import { siteRebuildTargetWhere, type SiteRebuildListing, type SiteRebuildState } from "@supatype/shared/site-rebuilds"

/** How often the card reads again while a rebuild is on its way. */
const REFRESH_MS = 10_000

/** What the person needs before pressing the button: no target, no model, or a pause. Null when all is well. */
function stateNotice(state: SiteRebuildState): string | null {
  if (state.target === null) return "No build target is set. Add build.rebuild.target to supatype.config.ts and run supatype push."
  if (state.watching.length === 0) return "No model rebuilds the site yet. Add site: { rebuild: true } to a model."
  if (state.paused) return "Rebuilds are paused after repeated failures. Fix the build target, then run supatype site rebuild resume."
  return null
}

function targetText(state: SiteRebuildState): string {
  const target = state.target
  if (target === null) return "Not set"
  const label = target.kind === "github" ? "GitHub" : target.kind === "webhook" ? "Webhook" : "Supatype"
  return `${label} ${siteRebuildTargetWhere(target)}`.trim()
}

function RebuildRows({ listing }: { listing: SiteRebuildListing }): React.ReactElement {
  if (listing.rebuilds.length === 0) return <p className="px-4 py-3 text-xs text-muted-foreground">No rebuilds yet.</p>
  return (
    <div className="overflow-x-auto">
      <Table>
        <thead>
          <tr className="border-b border-border bg-muted/40">
            <Th className="px-4 py-2.5">Status</Th>
            <Th className="px-4 py-2.5">What changed</Th>
            <Th className="px-4 py-2.5">When</Th>
            <Th className="px-4 py-2.5">Version</Th>
          </tr>
        </thead>
        <tbody>
          {listing.rebuilds.map((row) => (
            <tr key={row.id} className="border-b border-border last:border-0">
              <Td className="px-4 py-3">
                <Badge variant={REBUILD_STATUS_VARIANT[row.status]}>{REBUILD_STATUS_LABEL[row.status]}</Badge>
                {row.error !== null && <div className="mt-1 text-xs text-muted-foreground">{row.error}</div>}
              </Td>
              <Td className="px-4 py-3">{changesText(row)}</Td>
              <Td className="px-4 py-3 text-xs text-muted-foreground">{new Date(row.sentAt ?? row.createdAt).toLocaleString()}</Td>
              <Td className="px-4 py-3 font-mono text-xs">{row.deploymentVersion ?? ""}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  )
}

/** What the card needs from its host. */
export interface ContentRebuildsProps {
  api: SiteRebuildsApi
  /**
   * Whether the signed-in Studio role may press Rebuild now ({@link siteRebuildOffered}). A host that
   * cannot tell leaves it true: only what the server has said is withheld, and the server still refuses.
   */
  mayRebuild?: boolean
}

/**
 * Content-triggered rebuilds of the static site: where a change is sent, the newest requests with
 * where each is, and "Rebuild now". The same card on self-host and Cloud; the host supplies `api`.
 */
export function ContentRebuildsCard({ api, mayRebuild = true }: ContentRebuildsProps): React.ReactElement {
  const { data, error, refetch } = useApiQuery<SiteRebuildListing>(() => api.list(), [api])
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  useInterval(refetch, data !== null && hasOpenRebuild(data.rebuilds) ? REFRESH_MS : null)

  const onRebuild = useCallback(() => {
    setStarting(true)
    setStartError(null)
    api
      .rebuildNow()
      .catch((err: unknown) => setStartError(err instanceof Error ? err.message : "Could not start a rebuild"))
      .finally(() => {
        setStarting(false)
        refetch()
      })
  }, [api, refetch])

  if (error !== null && data === null) return <ErrorBanner message={error} onRetry={refetch} />
  if (data === null) return <LoadingRows />
  const notice = stateNotice(data.state)
  return (
    <div className="flex flex-col gap-3">
      {startError !== null && <ErrorBanner message={startError} />}
      {notice !== null && <Notice>{notice}</Notice>}
      <Card>
        <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-2">
          <div>
            <h3 className="text-sm font-medium text-foreground">Content rebuilds</h3>
            <p className="text-xs text-muted-foreground">
              Target: {targetText(data.state)}. Watching: {data.state.watching.length === 0 ? "no model" : data.state.watching.join(", ")}.
            </p>
          </div>
          {mayRebuild ? (
            <Button size="xs" disabled={starting || data.state.target === null} onClick={onRebuild}>
              {starting ? "Requesting..." : "Rebuild now"}
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground">Your Studio role can&apos;t rebuild the site.</span>
          )}
        </div>
        <RebuildRows listing={data} />
      </Card>
    </div>
  )
}

/** The card on the project server's own routes, for a host whose Studio talks to the gateway directly (self-host). */
export function ClientContentRebuilds(): React.ReactElement {
  const client = useAdminClient()
  const api = useMemo(() => clientSiteRebuildsApi(client), [client])
  const capability = useStudioCapability()
  return <ContentRebuildsCard api={api} mayRebuild={siteRebuildOffered(capability)} />
}
