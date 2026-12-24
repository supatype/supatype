import React from "react"
import { CodeBlock, LoadingRows } from "../../components/ui.js"
import { EmptyState } from "../../components/EmptyState.js"
import { ErrorBanner } from "../../components/ErrorBanner.js"
import { extensionMissing } from "../../hooks/useTopics.js"
import type { ApiQueryResult } from "../../hooks/useApiQuery.js"
import { displayTopic, TOPICS_SCHEMA, type TopicSummary } from "../../lib/topics.js"

/** What a project declares to get a topic (Phase-31 section 0.2). */
export const DECLARE_SNIPPET = `export type OrderEvents = Topic<"order-events", {
  event: {
    orderId: UUID
    status: "placed" | "paid" | "shipped" | "cancelled"
    total: number
  }
  key: "orderId"
  access: {
    publish: Role<"api">
    subscribe: Role<"worker">
  }
  groups: {
    fulfilment: Role<"worker">
  }
}>`

/** The page a project with no topics gets: how to declare one. */
export function NoTopics(): React.ReactElement {
  return (
    <div className="space-y-3">
      <EmptyState
        title="No topics yet"
        description="A topic is an ordered, replayable log of events. Declare one in your schema and push it; it shows up here with its rate, backlog and consumer groups."
      />
      <CodeBlock>{DECLARE_SNIPPET}</CodeBlock>
    </div>
  )
}

/** The name a topic is shown by, qualified when it is not in the generated `topics` schema. */
export function topicLabel(topic: Pick<TopicSummary, "schema" | "table">): string {
  const name = displayTopic(topic.table)
  return topic.schema === TOPICS_SCHEMA ? name : `${topic.schema}.${name}`
}

/** A topic as `schema.table`: how a page's address names it, and its Kafka topic name. */
export function topicValue(topic: Pick<TopicSummary, "schema" | "table">): string {
  return `${topic.schema}.${topic.table}`
}

/** The address of one topic's events. */
export function eventsHref(topic: Pick<TopicSummary, "schema" | "table">): string {
  return `/topics/events?topic=${encodeURIComponent(topicValue(topic))}`
}

/** The address of one topic's sync errors. */
export function syncErrorsHref(topic: Pick<TopicSummary, "schema" | "table">): string {
  return `/topics/sync-errors?topic=${encodeURIComponent(topicValue(topic))}`
}

/**
 * What a Topics page shows while its read is in flight, when it fails, and when pg_topics is not
 * installed; `children` gets the data once there is some. `empty` says the data holds no topics.
 */
export function TopicsBoundary<T>({ query, empty, children }: {
  query: ApiQueryResult<T>
  empty: (data: T) => boolean
  children: (data: T) => React.ReactNode
}): React.ReactElement {
  const { data, loading, error, failure, refetch } = query
  if (extensionMissing(failure)) return <NoTopics />
  if (error !== null) return <ErrorBanner message={error} onRetry={refetch} />
  if (loading && data === null) return <LoadingRows />
  if (data === null || empty(data)) return <NoTopics />
  return <>{children(data)}</>
}
