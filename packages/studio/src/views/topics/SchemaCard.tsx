import React from "react"
import { Card, TextLink } from "../../components/ui.js"
import { useTopicOverviewWhen, useTopicsReadable } from "../../hooks/useTopics.js"
import { formatDuration, type TopicSummary } from "../../lib/topics.js"
import { eventsHref, topicLabel } from "./shared.js"

function TopicLine({ topic }: { topic: TopicSummary }): React.ReactElement {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2 text-sm">
      <TextLink to={eventsHref(topic)} className="font-medium">{topicLabel(topic)}</TextLink>
      <span className="text-xs text-muted-foreground">
        {topic.bands} {topic.bands === 1 ? "band" : "bands"}, {formatDuration(topic.retentionSeconds)} retention, {topic.durability}, {topic.groupCount} {topic.groupCount === 1 ? "group" : "groups"}
      </span>
    </li>
  )
}

/**
 * The project's topics, for the schema view beside its tables. Hidden when there are none, or when
 * pg_topics is absent or unreadable: the schema view has nothing to say about topics then.
 */
export function TopicsSchemaCard(): React.ReactElement | null {
  const { data } = useTopicOverviewWhen(useTopicsReadable())
  if (data === null || data.topics.length === 0) return null
  return (
    <Card className="mb-3 flex-shrink-0">
      <div className="px-4 py-2 border-b border-border text-sm font-medium">Topics</div>
      <ul className="m-0 list-none divide-y divide-border p-0">
        {data.topics.map((topic) => <TopicLine key={`${topic.schema}.${topic.table}`} topic={topic} />)}
      </ul>
    </Card>
  )
}
