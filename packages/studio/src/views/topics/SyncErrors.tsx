import React, { useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Badge, Button, Card, Notice, PageHeader, Pager, Select, TableCard, Td, Th } from "../../components/ui.js"
import { EmptyState } from "../../components/EmptyState.js"
import { ErrorBanner } from "../../components/ErrorBanner.js"
import { useRetryErrors, useSyncErrors, useTopicOverview, type Retry, type SyncErrors, type TopicRow } from "../../hooks/useTopics.js"
import { SYNC_ERRORS_PAGE_SIZE, stallText, type SyncError, type TopicSummary } from "../../lib/topics.js"
import { TopicsBoundary, topicLabel } from "./shared.js"

const topicValue = (topic: Pick<TopicSummary, "schema" | "table">): string => `${topic.schema}.${topic.table}`

function ErrorLine({ failure }: { failure: SyncError }): React.ReactElement {
  return (
    <tr className="border-b border-border last:border-0 align-top hover:bg-accent/50">
      <Td className="tabular-nums">{failure.band}</Td>
      <Td className="tabular-nums">{failure.offset}</Td>
      <Td className="font-mono text-xs">{failure.key ?? ""}</Td>
      <Td className="text-xs text-muted-foreground whitespace-nowrap">{failure.failedAt}</Td>
      <Td className="text-sm">{failure.error}</Td>
      <Td><pre className="m-0 font-mono text-xs whitespace-pre-wrap break-all">{JSON.stringify(failure.value, null, 2) ?? "null"}</pre></Td>
    </tr>
  )
}

function RetryResult({ retry }: { retry: Retry }): React.ReactElement | null {
  if (retry.error !== null) return <ErrorBanner message={retry.error} />
  if (retry.outcome === null) return null
  return <Notice>{retry.outcome.retried} retried, {retry.outcome.failed} failed again. Each call takes the 50 oldest records.</Notice>
}

/** The stall the extension reports for this topic, in the same words the overview and Dashboard use. */
function StallCard({ topic }: { topic: TopicRow }): React.ReactElement | null {
  const stall = topic.health?.stall ?? null
  if (stall === null) return null
  return (
    <Card className="p-4 space-y-1">
      <Badge variant="red">Sync stalled</Badge>
      <div className="text-sm">{stallText(stall)}</div>
      <div className="text-xs text-muted-foreground">An error other than a data or constraint error stops the sync at that record. It tries again each second. Fix the cause and it moves on; retrying below does not clear it.</div>
    </Card>
  )
}

function ErrorsTable({ data, page, onPage, busy }: { data: SyncErrors; page: number; onPage: (page: number) => void; busy: boolean }): React.ReactElement {
  if (data.total === 0) return <EmptyState title="No failed records" description="Every record the sync has read fit the table." />
  return (
    <div>
      <TableCard head={<><Th>Band</Th><Th>Offset</Th><Th>Key</Th><Th>Failed</Th><Th>Reason</Th><Th>Event</Th></>}>
        {data.errors.map((failure) => <ErrorLine key={`${failure.band}.${failure.offset}`} failure={failure} />)}
      </TableCard>
      <Pager at={{ page, pageSize: SYNC_ERRORS_PAGE_SIZE, total: data.total }} onPage={onPage} busy={busy} />
    </div>
  )
}

function TopicErrors({ topic }: { topic: TopicRow }): React.ReactElement {
  const [page, setPage] = useState(0)
  const { data, loading, error, refetch } = useSyncErrors(topic, page)
  const retry = useRetryErrors(topic)
  return (
    <div className="space-y-4">
      <StallCard topic={topic} />
      <div className="flex items-center gap-3">
        <Button variant="primary" disabled={retry.busy || (data?.total ?? 0) === 0} onClick={() => void retry.run(refetch)}>Retry failed records</Button>
        {data !== null && <span className="text-sm text-muted-foreground">{data.total} failed {data.total === 1 ? "record" : "records"}</span>}
      </div>
      <RetryResult retry={retry} />
      {error !== null ? <ErrorBanner message={error} onRetry={refetch} /> : data !== null && <ErrorsTable data={data} page={page} onPage={setPage} busy={loading} />}
    </div>
  )
}

export function TopicsSyncErrors(): React.ReactElement {
  const overview = useTopicOverview()
  const [params, setParams] = useSearchParams()
  const named = params.get("topic")
  return (
    <TopicsBoundary query={overview} empty={(data) => data.topics.length === 0}>
      {(data) => {
        const synced = data.topics.filter((t) => t.synced)
        const topic = synced.find((t) => topicValue(t) === named) ?? synced[0]
        if (topic === undefined) {
          return (
            <div className="space-y-4">
              <PageHeader title="Sync errors" />
              <EmptyState title="No table topics" description="A table topic keeps a typed table in step with a topic, and records that do not fit it land here. None of this project's topics sync to a table." />
            </div>
          )
        }
        return (
          <div className="space-y-4">
            <PageHeader
              title="Sync errors"
              scope={
                <Select aria-label="Topic" value={topicValue(topic)} onChange={(e) => setParams({ topic: e.target.value })}>
                  {synced.map((t) => <option key={topicValue(t)} value={topicValue(t)}>{topicLabel(t)}</option>)}
                </Select>
              }
            />
            <TopicErrors key={topicValue(topic)} topic={topic} />
          </div>
        )
      }}
    </TopicsBoundary>
  )
}
