import React from "react"
import { DeclaredStatusCard } from "../../components/Declared.js"
import { TextLink } from "../../components/ui.js"
import { useTopicHealth } from "../../hooks/useTopics.js"
import { useSqlReadable } from "../../hooks/useSqlReadable.js"
import { healthProblems, unhealthy } from "../../lib/topics.js"
import { topicLabel } from "./shared.js"

/**
 * Topics that fail `topic.health()`, for the Dashboard beside the other health panels. Hidden when
 * the project has no topics, or when health cannot be read (no pg_topics, or a role that may not
 * run SQL): a card that says nothing is worse than none.
 */
export function TopicsHealthCard(): React.ReactElement | null {
  const { data } = useTopicHealth(useSqlReadable())
  if (data === null || data.length === 0) return null
  const failing = unhealthy(data)
  const words = failing.length === 0 ? "all ok" : `${failing.length} of ${data.length} not ok`
  return (
    <DeclaredStatusCard status={{ title: "Topics health", failing: failing.length > 0, words }}>
      {failing.map((row) => (
        <div key={`${row.schema}.${row.table}`} className="text-sm">
          <TextLink to="/topics" className="font-medium">{topicLabel(row)}</TextLink>
          {healthProblems(row).map((problem) => <div key={problem} className="text-xs text-muted-foreground">{problem}</div>)}
        </div>
      ))}
    </DeclaredStatusCard>
  )
}
