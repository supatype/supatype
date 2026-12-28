import React from "react"
import { Badge, PageHeader, TableCard, Td, Th } from "../../components/ui.js"
import { EmptyState } from "../../components/EmptyState.js"
import { useTopicGroups } from "../../hooks/useTopics.js"
import { formatElapsed } from "../../lib/elapsed.js"
import { displayTopic, type GroupRow } from "../../lib/topics.js"
import { TopicsBoundary } from "./shared.js"

/** Who is reading the group: the lease holder, Kafka members, or nobody. */
function Reader({ group }: { group: GroupRow }): React.ReactElement {
  if (group.holder !== null) {
    return (
      <>
        <span>{group.holder}</span>
        <div className="text-xs text-muted-foreground">lease expires in {formatElapsed(group.leaseExpiresInSeconds ?? 0)}</div>
      </>
    )
  }
  if (group.members > 0) return <span>{group.members} Kafka {group.members === 1 ? "member" : "members"}</span>
  return <span className="text-muted-foreground">idle</span>
}

function Positions({ group }: { group: GroupRow }): React.ReactElement {
  if (group.bands.length === 0) return <span className="text-xs text-muted-foreground">nothing committed</span>
  return (
    <div className="flex flex-wrap gap-1">
      {group.bands.map((band) => (
        <Badge key={band.band} variant={band.lag > 0 ? "yellow" : "outline"} title={`Next to read: ${band.position}. Behind by ${band.lag}.`}>
          band {band.band}: {band.position} (lag {band.lag.toLocaleString()})
        </Badge>
      ))}
    </div>
  )
}

function GroupLine({ group }: { group: GroupRow }): React.ReactElement {
  return (
    <tr className="border-b border-border last:border-0 hover:bg-accent/50">
      <Td className="font-medium">{displayTopic(group.table)}</Td>
      <Td>{group.group}</Td>
      <Td><Reader group={group} /></Td>
      <Td className="tabular-nums">{group.lag.toLocaleString()}</Td>
      <Td><Positions group={group} /></Td>
    </tr>
  )
}

export function TopicsGroups(): React.ReactElement {
  const query = useTopicGroups()
  return (
    <div className="space-y-4">
      <PageHeader title="Groups" />
      <TopicsBoundary query={query} empty={(data) => data.topicCount === 0}>
        {({ groups }) => groups.length === 0 ? (
          <EmptyState title="No consumer groups yet" description="A group shows here once a reader commits a position or holds a lease on a topic." />
        ) : (
          <TableCard head={<><Th>Topic</Th><Th>Group</Th><Th>Reader</Th><Th>Lag</Th><Th>Position per band</Th></>}>
            {groups.map((group) => <GroupLine key={`${group.table}.${group.group}`} group={group} />)}
          </TableCard>
        )}
      </TopicsBoundary>
    </div>
  )
}
