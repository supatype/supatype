import React, { useState } from "react"
import type { VersionDiff, VersionSummary } from "@supatype/client"
import { formatTimestamp } from "../lib/utils.js"
import { fetchVersionDiff, restoreToVersion, versionName, versionRefOf } from "../lib/aggregate-versions.js"
import { useAdminClient } from "../hooks/useAdminClient.js"
import { useAggregateVersions } from "../hooks/useAggregateVersions.js"
import type { ModelConfig } from "../config.js"
import { EmptyState } from "./EmptyState.js"
import { ErrorBanner } from "./ErrorBanner.js"
import { VersionComparison } from "./VersionComparison.js"
import { Badge, Button, Card, Table, Td, Th } from "./ui.js"

interface AggregateVersionHistoryProps {
  model: ModelConfig
  recordId: string
}

/** How a row stands: whether it is the current version, the one picked, and whether a restore is under way. */
interface VersionRowState {
  current: boolean
  selected: boolean
  busy: boolean
}

interface VersionRowProps {
  version: VersionSummary
  state: VersionRowState
  onSelect(): void
  onRestore(): void
}

function VersionRow({ version, state, onSelect, onRestore }: VersionRowProps): React.ReactElement {
  const { current, selected, busy } = state
  return (
    <tr className={selected ? "bg-accent/50" : undefined} onClick={onSelect}>
      <Td className="font-mono">
        {versionName(version)}
        {version.label !== null && <span className="ml-1 text-xs text-muted-foreground">v{version.version}</span>}
        {current && <Badge variant="green" className="ml-2">Current</Badge>}
      </Td>
      <Td>{version.change_summary ?? <span className="text-muted-foreground">-</span>}</Td>
      <Td className="text-muted-foreground">{formatTimestamp(version.created_at)}</Td>
      <Td className="text-muted-foreground font-mono text-xs">{version.created_by ?? "-"}</Td>
      <Td className="text-right">
        {!current && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={(e) => { e.stopPropagation(); onRestore() }}>
            Restore
          </Button>
        )}
      </Td>
    </tr>
  )
}

/** The state of the comparison with the current version and of a restore: what is picked, what it came to, what went wrong. */
function useComparison(model: ModelConfig, recordId: string, newest: VersionSummary | undefined) {
  const client = useAdminClient()
  const [selected, setSelected] = useState<number | null>(null)
  const [diff, setDiff] = useState<VersionDiff | null>(null)
  const [error, setError] = useState<string | null>(null)
  const select = async (version: VersionSummary): Promise<void> => {
    setSelected(version.version)
    setDiff(null)
    if (newest === undefined || version.version === newest.version) return
    const result = await fetchVersionDiff(client, model, recordId, { from: versionRefOf(version), to: versionRefOf(newest) })
    setDiff(result.data)
    setError(result.error)
  }
  return { selected, diff, error, setError, select }
}

/**
 * A record's history for a model that keeps versions without drafts, read through the version
 * functions: each version by its label with what it changed, a comparison with the current one that
 * names child rows, and a restore made against the version the editor saw.
 */
export function AggregateVersionHistory({ model, recordId }: AggregateVersionHistoryProps): React.ReactElement {
  const client = useAdminClient()
  const history = useAggregateVersions(model, recordId)
  const [busy, setBusy] = useState(false)
  const newest = history.versions[0]
  const comparison = useComparison(model, recordId, newest)

  const restore = async (version: VersionSummary): Promise<void> => {
    setBusy(true)
    const result = await restoreToVersion(client, model, recordId, { version: versionRefOf(version), expected: newest === undefined ? undefined : versionRefOf(newest) })
    comparison.setError(result.error)
    if (result.error === null) await history.reload()
    setBusy(false)
  }

  const error = history.error ?? comparison.error
  if (history.loading) return <Card className="p-6 text-sm text-muted-foreground">Loading history…</Card>
  if (history.versions.length === 0) {
    if (error !== null) return <ErrorBanner message={error} onRetry={() => { void history.reload() }} />
    return <EmptyState title="No versions yet" description="A version is recorded the first time this record is saved." />
  }
  return (
    <div className="space-y-4">
      {error !== null && <ErrorBanner message={error} onRetry={() => { void history.reload() }} />}
      <Card className="overflow-x-auto">
        <Table>
          <thead className="border-b border-border">
            <tr><Th>Version</Th><Th>What changed</Th><Th>Saved</Th><Th>By</Th><Th className="text-right">Actions</Th></tr>
          </thead>
          <tbody className="divide-y divide-border">
            {history.versions.map((version) => (
              <VersionRow
                key={version.version}
                version={version}
                state={{ current: version.version === newest?.version, selected: comparison.selected === version.version, busy }}
                onSelect={() => { void comparison.select(version) }}
                onRestore={() => { void restore(version) }}
              />
            ))}
          </tbody>
        </Table>
      </Card>
      {comparison.diff !== null && <VersionComparison diff={comparison.diff} />}
    </div>
  )
}
