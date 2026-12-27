import React from "react"
import { Badge, Notice, PageHeader, TableCard, Td, TextLink, Th } from "../../components/ui.js"
import { useTopicOverview, type TopicOverview, type TopicRow } from "../../hooks/useTopics.js"
import { formatElapsed } from "../../lib/elapsed.js"
import { formatRate, healthProblems, publishPerMinute } from "../../lib/topics.js"
import { TopicsBoundary, eventsHref, syncErrorsHref, topicLabel } from "./shared.js"

function HealthCell({ topic }: { topic: TopicRow }): React.ReactElement {
  if (topic.health === null) return <Td><Badge variant="outline">unknown</Badge></Td>
  const problems = healthProblems(topic.health)
  return (
    <Td>
      <Badge variant={topic.health.ok ? "green" : "red"}>{topic.health.ok ? "ok" : "not ok"}</Badge>
      {problems.map((problem) => (
        <div key={problem} className="mt-1 text-xs text-muted-foreground">{problem}</div>
      ))}
      {topic.health.stall !== null && <TextLink to={syncErrorsHref(topic)} className="mt-1 block text-xs">See sync errors</TextLink>}
    </Td>
  )
}

function oldestUnread(topic: TopicRow): string {
  if (topic.activity === null) return "unknown"
  if (topic.groupCount === 0) return "no groups"
  return topic.activity.oldestUnreadSeconds === null ? "caught up" : formatElapsed(topic.activity.oldestUnreadSeconds)
}

function TopicLine({ topic }: { topic: TopicRow }): React.ReactElement {
  return (
    <tr className="border-b border-border last:border-0 hover:bg-accent/50">
      <Td className="font-medium"><TextLink to={eventsHref(topic)}>{topicLabel(topic)}</TextLink></Td>
      <Td className="tabular-nums">{topic.activity === null ? "unknown" : formatRate(publishPerMinute(topic.activity))}</Td>
      <Td className="tabular-nums">{topic.groupCount === 0 ? "no groups" : topic.backlog.toLocaleString()}</Td>
      <Td>{oldestUnread(topic)}</Td>
      <Td className="text-xs text-muted-foreground">{topic.bands} {topic.bands === 1 ? "band" : "bands"}, {formatElapsed(topic.retentionSeconds)} retention, {topic.durability}</Td>
      <HealthCell topic={topic} />
    </tr>
  )
}

function OverviewTable({ overview }: { overview: TopicOverview }): React.ReactElement {
  return (
    <div className="space-y-3">
      {overview.healthUnavailable && (
        <Notice>Health could not be read for this project, so the Health column shows unknown. It needs a role that may run topic.health().</Notice>
      )}
      <TableCard head={<><Th>Topic</Th><Th>Publish rate</Th><Th>Backlog</Th><Th>Oldest unread</Th><Th>Setup</Th><Th>Health</Th></>}>
        {overview.topics.map((topic) => <TopicLine key={`${topic.schema}.${topic.table}`} topic={topic} />)}
      </TableCard>
      <p className="text-xs text-muted-foreground">Publish rate is over the last 5 minutes. Backlog is how far the slowest group is behind.</p>
    </div>
  )
}

export function TopicsOverview(): React.ReactElement {
  const query = useTopicOverview()
  return (
    <div className="space-y-4">
      <PageHeader title="Topics" />
      <TopicsBoundary query={query} empty={(overview) => overview.topics.length === 0}>
        {(overview) => <OverviewTable overview={overview} />}
      </TopicsBoundary>
    </div>
  )
}
