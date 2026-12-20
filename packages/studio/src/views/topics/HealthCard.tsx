import React from "react"
import { Badge, Card, TextLink } from "../../components/ui.js"
import { useTopicHealth, useTopicsReadable } from "../../hooks/useTopics.js"
import { healthProblems, unhealthy } from "../../lib/topics.js"
import { topicLabel } from "./shared.js"

/**
 * Topics that fail `topic.health()`, for the Dashboard beside the other health panels. Hidden when
 * the project has no topics, or when health cannot be read (no pg_topics, or a role that may not
 * run SQL): a card that says nothing is worse than none.
 */
export function TopicsHealthCard(): React.ReactElement | null {
  const { data } = useTopicHealth(useTopicsReadable())
  if (data === null || data.length === 0) return null
  const failing = unhealthy(data)
  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-sm font-medium">Topics health</div>
        <Badge variant={failing.length === 0 ? "green" : "red"}>
          {failing.length === 0 ? "all ok" : `${failing.length} of ${data.length} not ok`}
        </Badge>
      </div>
      {failing.map((row) => (
        <div key={`${row.schema}.${row.table}`} className="text-sm">
          <TextLink to="/topics" className="font-medium">{topicLabel(row)}</TextLink>
          {healthProblems(row).map((problem) => <div key={problem} className="text-xs text-muted-foreground">{problem}</div>)}
        </div>
      ))}
    </Card>
  )
}
