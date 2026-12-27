import React from "react"
import { Badge, PageHeader, TableCard, Td, TextLink, Th, tableRowClass } from "../../components/ui.js"
import { useQueueOverview, type QueueRow } from "../../hooks/useQueues.js"
import { formatElapsed } from "../../lib/elapsed.js"
import { queueJobName } from "../../lib/queues.js"
import { formatUtc } from "../../lib/schedule-words.js"
import { RunBadge } from "../../components/RunBadge.js"
import { QueuesBoundary, deadLettersHref, messagesHref } from "./shared.js"

function LastRun({ row }: { row: QueueRow }): React.ReactElement {
  if (row.lastRun === undefined) return <div className="text-xs text-muted-foreground">last run unknown</div>
  if (row.lastRun === null) return <div className="text-xs text-muted-foreground">No runs yet</div>
  return (
    <div className="mt-1">
      <RunBadge run={row.lastRun} />
      <span className="ml-2 text-xs text-muted-foreground">{formatUtc(row.lastRun.startedAt)}</span>
    </div>
  )
}

function HandlerCell({ row }: { row: QueueRow }): React.ReactElement {
  if (row.handler === null) return <Td className="text-xs text-muted-foreground">no handler</Td>
  return (
    <Td>
      <TextLink to={`/jobs?job=${encodeURIComponent(queueJobName(row.queue))}`} className="font-mono text-xs">
        {row.handler.function}
      </TextLink>
      <LastRun row={row} />
    </Td>
  )
}

function DeadCell({ row }: { row: QueueRow }): React.ReactElement {
  if (row.dead === 0) return <Td className="tabular-nums">0</Td>
  return (
    <Td className="tabular-nums">
      <TextLink to={deadLettersHref(row.queue)}><Badge variant="red">{row.dead.toLocaleString("en-GB")}</Badge></TextLink>
    </Td>
  )
}

function QueueLine({ row }: { row: QueueRow }): React.ReactElement {
  return (
    <tr className={tableRowClass(true)}>
      <Td className="font-medium"><TextLink to={messagesHref(row.queue)}>{row.queue}</TextLink></Td>
      <Td className="tabular-nums">{row.waiting.toLocaleString("en-GB")}</Td>
      <Td className="tabular-nums">{row.received.toLocaleString("en-GB")}</Td>
      <Td className="tabular-nums">{row.delayed.toLocaleString("en-GB")}</Td>
      <DeadCell row={row} />
      <Td>{row.oldestWaitingSeconds === null ? "none waiting" : formatElapsed(row.oldestWaitingSeconds)}</Td>
      <HandlerCell row={row} />
    </tr>
  )
}

export function QueuesOverview(): React.ReactElement {
  const query = useQueueOverview()
  return (
    <div className="space-y-4">
      <PageHeader title="Queues" />
      <QueuesBoundary query={query} empty={(rows) => rows.length === 0}>
        {(rows) => (
          <TableCard head={<><Th>Queue</Th><Th>Waiting</Th><Th>Received</Th><Th>Delayed</Th><Th>Dead</Th><Th>Oldest waiting</Th><Th>Handler</Th></>}>
            {rows.map((row) => <QueueLine key={row.queue} row={row} />)}
          </TableCard>
        )}
      </QueuesBoundary>
    </div>
  )
}
