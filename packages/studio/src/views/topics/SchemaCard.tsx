import React from "react"
import { DeclaredListCard, type DeclaredRow } from "../../components/Declared.js"
import { useTopicOverviewWhen } from "../../hooks/useTopics.js"
import { useSqlReadable } from "../../hooks/useSqlReadable.js"
import { formatElapsed } from "../../lib/elapsed.js"
import type { TopicSummary } from "../../lib/topics.js"
import { eventsHref, topicLabel } from "./shared.js"

function topicRow(topic: TopicSummary): DeclaredRow {
  return {
    key: `${topic.schema}.${topic.table}`,
    name: topicLabel(topic),
    href: eventsHref(topic),
    summary: `${topic.bands} ${topic.bands === 1 ? "band" : "bands"}, ${formatElapsed(topic.retentionSeconds)} retention, ${topic.durability}, ${topic.groupCount} ${topic.groupCount === 1 ? "group" : "groups"}`,
  }
}

/**
 * The project's topics, for the schema view beside its tables. Hidden when there are none, or when
 * pg_topics is absent or unreadable: the schema view has nothing to say about topics then.
 */
export function TopicsSchemaCard(): React.ReactElement | null {
  const { data } = useTopicOverviewWhen(useSqlReadable())
  if (data === null || data.topics.length === 0) return null
  return <DeclaredListCard title="Topics" rows={data.topics.map(topicRow)} />
}
