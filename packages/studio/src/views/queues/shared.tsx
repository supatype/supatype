import React from "react"
import { useSearchParams } from "react-router-dom"
import { DeclareFirst, DeclaredBoundary } from "../../components/Declared.js"
import { NamePicker } from "../../components/NamePicker.js"
import { Notice, PageHeader } from "../../components/ui.js"
import type { ApiQueryResult } from "../../hooks/useApiQuery.js"
import { queuesMissing, useQueueList } from "../../hooks/useQueues.js"
import type { QueueConfig } from "../../lib/queues.js"

/** What a project declares to get a queue (Phase-33 section 3). */
export const QUEUE_SNIPPET = `export type SendWelcome = Queue<"send-welcome", {
  message: {
    userId: UUID
    locale: "en" | "de"
  }
  visibility: "30 seconds"
  attempts: 5
  backoff: "10 seconds"
  retention: "7 days"
  partitions: 4
  access: {
    send: Any<[Private, Role<"api">]>
    receive: Role<"worker">
  }
  handler: {
    function: "send-welcome"
    batch: 10
    timeout: 30000
  }
}>`

/** The page a project with no queues gets: how to declare one. */
function NoQueues(): React.ReactElement {
  return (
    <DeclareFirst
      title="No queues yet"
      description="A queue holds jobs until a worker finishes them, and retries the ones that fail. Declare one in your schema and push it; it shows up here with its counts and dead letters."
      snippet={QUEUE_SNIPPET}
    />
  )
}

/** A Queues page's read; `empty` says the data holds no queues. */
export function QueuesBoundary<T>({ query, empty, children }: {
  query: ApiQueryResult<T>
  empty: (data: T) => boolean
  children: (data: T) => React.ReactNode
}): React.ReactElement {
  const read = { query, absent: queuesMissing(query.failure), empty, placeholder: <NoQueues /> }
  return <DeclaredBoundary read={read}>{children}</DeclaredBoundary>
}

export function messagesHref(queue: string): string {
  return `/queues/messages?queue=${encodeURIComponent(queue)}`
}

export function deadLettersHref(queue: string): string {
  return `/queues/dead-letters?queue=${encodeURIComponent(queue)}`
}

/**
 * A role that row level security hides the group from would see finished messages as waiting and no
 * dead letters at all, so it is told instead.
 */
const UNREADABLE = <Notice>This database role cannot read this queue's share group, so Studio cannot show its messages.</Notice>

/** A page about one queue: the one its address names, else the first, with a picker beside the title. */
export function QueuePage({ title, children }: {
  title: string
  children: (queue: QueueConfig) => React.ReactNode
}): React.ReactElement {
  const list = useQueueList()
  const [params, setParams] = useSearchParams()
  const named = params.get("queue")
  return (
    <div className="space-y-4">
      <QueuesBoundary query={list} empty={(queues) => queues.length === 0}>
        {(queues) => {
          const queue = queues.find((q) => q.queue === named) ?? queues[0]
          if (queue === undefined) return null
          const options = queues.map((q) => ({ value: q.queue, label: q.queue }))
          return (
            <div className="space-y-4">
              <PageHeader
                title={title}
                scope={<NamePicker label="Queue" options={options} value={queue.queue} onChange={(value) => setParams({ queue: value })} />}
              />
              <React.Fragment key={queue.queue}>{queue.readable ? children(queue) : UNREADABLE}</React.Fragment>
            </div>
          )
        }}
      </QueuesBoundary>
    </div>
  )
}
