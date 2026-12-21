import React, { useState } from "react"
import { useSearchParams } from "react-router-dom"
import { Button, Card, Input, PageHeader, Pager, Select, TableCard, Td, Th } from "../../components/ui.js"
import { EmptyState } from "../../components/EmptyState.js"
import { ErrorBanner } from "../../components/ErrorBanner.js"
import { useTopicEvents, useTopicOverview, type TopicEvents, type TopicOverview } from "../../hooks/useTopics.js"
import {
  EVENTS_PAGE_SIZE,
  NO_EVENT_FILTERS,
  formatDropDate,
  type EventFilters,
  type TopicEvent,
  type TopicPartition,
  type TopicSummary,
} from "../../lib/topics.js"
import { TopicsBoundary, topicLabel } from "./shared.js"

const topicValue = (topic: Pick<TopicSummary, "schema" | "table">): string => `${topic.schema}.${topic.table}`

/** An event's value as indented JSON, whether the proxy decoded it or left it as text. */
function asJson(value: unknown): string {
  return JSON.stringify(value, null, 2) ?? "null"
}

function EventLine({ event }: { event: TopicEvent }): React.ReactElement {
  return (
    <tr className="border-b border-border last:border-0 align-top hover:bg-accent/50">
      <Td className="tabular-nums">{event.band}</Td>
      <Td className="tabular-nums">{event.offset ?? "unstamped"}</Td>
      <Td className="font-mono text-xs">{event.key ?? ""}</Td>
      <Td className="text-xs text-muted-foreground whitespace-nowrap">{event.publishedAt}</Td>
      <Td><pre className="m-0 font-mono text-xs whitespace-pre-wrap break-all">{asJson(event.value)}</pre></Td>
    </tr>
  )
}

function PartitionLine({ partition }: { partition: TopicPartition }): React.ReactElement {
  return (
    <tr className="border-b border-border last:border-0">
      <Td className="font-mono text-xs">{partition.name}</Td>
      <Td className="text-xs text-muted-foreground">
        {partition.from === null || partition.to === null ? "unknown" : `${formatDropDate(partition.from)} to ${formatDropDate(partition.to)}`}
      </Td>
      <Td>{partition.dropsAt === null ? "unknown" : formatDropDate(partition.dropsAt)}</Td>
    </tr>
  )
}

function Partitions({ partitions }: { partitions: readonly TopicPartition[] }): React.ReactElement | null {
  if (partitions.length === 0) return null
  return (
    <div className="space-y-1">
      <h2 className="text-sm font-medium">Day partitions</h2>
      <TableCard head={<><Th>Partition</Th><Th>Holds</Th><Th>Dropped on</Th></>}>
        {partitions.map((partition) => <PartitionLine key={partition.name} partition={partition} />)}
      </TableCard>
    </div>
  )
}

interface FilterBarProps {
  bands: number
  applied: EventFilters
  onApply: (filters: EventFilters) => void
}

function FilterBar({ bands, applied, onApply }: FilterBarProps): React.ReactElement {
  const [draft, setDraft] = useState<EventFilters>(applied)
  const set = (patch: Partial<EventFilters>): void => setDraft((current) => ({ ...current, ...patch }))
  return (
    <Card className="p-3">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => { e.preventDefault(); onApply(draft) }}
      >
        <Input aria-label="Key" placeholder="Key" className="w-44" value={draft.key} onChange={(e) => set({ key: e.target.value })} />
        <Select aria-label="Band" value={draft.band} onChange={(e) => set({ band: e.target.value })}>
          <option value="">All bands</option>
          {Array.from({ length: bands }, (_, band) => <option key={band} value={String(band)}>Band {band}</option>)}
        </Select>
        <Input aria-label="From offset" placeholder="From offset" inputMode="numeric" className="w-32" value={draft.fromOffset} onChange={(e) => set({ fromOffset: e.target.value })} />
        <Input aria-label="Since (UTC)" title="Since (UTC)" type="datetime-local" className="w-52" value={draft.since} onChange={(e) => set({ since: e.target.value })} />
        <Button type="submit" variant="primary">Apply</Button>
        <Button type="button" onClick={() => { setDraft(NO_EVENT_FILTERS); onApply(NO_EVENT_FILTERS) }}>Clear</Button>
      </form>
    </Card>
  )
}

interface BrowserProps {
  topic: TopicSummary
}

/** One topic's events under the filters, a page at a time. */
function EventBrowser({ topic }: BrowserProps): React.ReactElement {
  const [filters, setFilters] = useState<EventFilters>(NO_EVENT_FILTERS)
  const [page, setPage] = useState(0)
  const { data, loading, error, refetch } = useTopicEvents({ topic, filters, page })
  const apply = (next: EventFilters): void => { setFilters(next); setPage(0) }
  return (
    <div className="space-y-4">
      <FilterBar key={topicValue(topic)} bands={topic.bands} applied={filters} onApply={apply} />
      {error !== null ? <ErrorBanner message={error} onRetry={refetch} /> : <Results data={data} loading={loading} page={page} onPage={setPage} />}
      {data !== null && <Partitions partitions={data.partitions} />}
    </div>
  )
}

function Results({ data, loading, page, onPage }: { data: TopicEvents | null; loading: boolean; page: number; onPage: (page: number) => void }): React.ReactElement {
  if (data === null) return <p className="text-sm text-muted-foreground">Loading events…</p>
  if (data.events.length === 0) return <EmptyState title="No events" description="Nothing in this topic matches. Events are removed when their day partition is dropped." />
  return (
    <div>
      <TableCard head={<><Th>Band</Th><Th>Offset</Th><Th>Key</Th><Th>Published</Th><Th>Event</Th></>}>
        {data.events.map((event, i) => <EventLine key={`${event.band}.${event.offset ?? `u${i}`}.${event.publishedAt}`} event={event} />)}
      </TableCard>
      <Pager at={{ page, pageSize: EVENTS_PAGE_SIZE, total: data.total }} onPage={onPage} busy={loading} />
    </div>
  )
}

function TopicPicker({ overview, selected, onSelect }: { overview: TopicOverview; selected: string; onSelect: (value: string) => void }): React.ReactElement {
  return (
    <Select aria-label="Topic" value={selected} onChange={(e) => onSelect(e.target.value)}>
      {overview.topics.map((topic) => <option key={topicValue(topic)} value={topicValue(topic)}>{topicLabel(topic)}</option>)}
    </Select>
  )
}

export function TopicsEvents(): React.ReactElement {
  const overview = useTopicOverview()
  const [params, setParams] = useSearchParams()
  const named = params.get("topic")
  return (
    <div className="space-y-4">
      <TopicsBoundary query={overview} empty={(data) => data.topics.length === 0}>
        {(data) => {
          const topic = data.topics.find((t) => topicValue(t) === named) ?? data.topics[0]
          if (topic === undefined) return null
          return (
            <div className="space-y-4">
              <PageHeader
                title="Events"
                scope={<TopicPicker overview={data} selected={topicValue(topic)} onSelect={(value) => setParams({ topic: value })} />}
              />
              <EventBrowser key={topicValue(topic)} topic={topic} />
            </div>
          )
        }}
      </TopicsBoundary>
    </div>
  )
}
