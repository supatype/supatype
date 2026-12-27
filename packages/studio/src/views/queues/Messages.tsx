import React, { useState } from "react"
import { EmptyState } from "../../components/EmptyState.js"
import { ErrorBanner } from "../../components/ErrorBanner.js"
import { JsonValue } from "../../components/JsonValue.js"
import { Badge, LoadingRows, Notice, Pager, TableCard, Td, Th, tableRowClass, type BadgeVariant } from "../../components/ui.js"
import { useQueueMessages } from "../../hooks/useQueues.js"
import { QUEUES_PAGE_SIZE, type MessageState, type QueueConfig, type QueueMessage } from "../../lib/queues.js"
import { QueuePage } from "./shared.js"

const STATE_VARIANT: Record<MessageState, BadgeVariant> = { waiting: "outline", received: "blue", delayed: "yellow" }

/** Why a message has no id yet: it has no position until the stamper gives it one. */
function noId(message: QueueMessage): string {
  return message.state === "delayed" ? "not sent yet" : "unstamped"
}

function MessageLine({ message }: { message: QueueMessage }): React.ReactElement {
  return (
    <tr className={tableRowClass(true)}>
      <Td className="font-mono text-xs whitespace-nowrap">{message.id ?? noId(message)}</Td>
      <Td><Badge variant={STATE_VARIANT[message.state]}>{message.state}</Badge></Td>
      <Td className="tabular-nums">{message.attempt}</Td>
      <Td className="text-xs text-muted-foreground whitespace-nowrap">{message.returnsAt ?? ""}</Td>
      <Td className="text-xs text-muted-foreground whitespace-nowrap">{message.sentAt ?? ""}</Td>
      <Td><JsonValue value={message.message} /></Td>
    </tr>
  )
}

function MessageList({ queue }: { queue: string }): React.ReactElement {
  const [page, setPage] = useState(0)
  const { data, loading, error, refetch } = useQueueMessages(queue, page)
  if (error !== null) return <ErrorBanner message={error} onRetry={refetch} />
  if (data === null) return <LoadingRows />
  if (data.messages.length === 0 && page === 0) {
    return <EmptyState title="No messages" description="Nothing is waiting, received or delayed. A finished message leaves this list." action={refetch} actionLabel="Refresh" />
  }
  return (
    <div>
      <TableCard head={<><Th>Id</Th><Th>State</Th><Th>Attempt</Th><Th>Returns</Th><Th>Sent</Th><Th>Message</Th></>}>
        {data.messages.map((message, i) => <MessageLine key={message.id ?? `${message.state}-${i}`} message={message} />)}
      </TableCard>
      <Pager at={{ page, pageSize: QUEUES_PAGE_SIZE, total: data.total }} onPage={setPage} busy={loading} />
    </div>
  )
}

/** A role that row level security hides the group from would see finished messages as waiting. */
function messagesOf(queue: QueueConfig): React.ReactElement {
  if (!queue.readable) {
    return <Notice>This database role cannot read this queue's share group, so Studio cannot tell which messages are finished.</Notice>
  }
  return <MessageList queue={queue.queue} />
}

export function QueuesMessages(): React.ReactElement {
  return <QueuePage title="Messages">{messagesOf}</QueuePage>
}
