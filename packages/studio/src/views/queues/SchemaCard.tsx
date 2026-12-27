import React from "react"
import { DeclaredListCard, type DeclaredRow } from "../../components/Declared.js"
import { useQueueListForPanel } from "../../hooks/useQueues.js"
import { formatElapsed } from "../../lib/elapsed.js"
import type { QueueConfig } from "../../lib/queues.js"
import { messagesHref } from "./shared.js"

function queueRow(queue: QueueConfig): DeclaredRow {
  const partitions = `${queue.partitions} ${queue.partitions === 1 ? "partition" : "partitions"}`
  const handler = queue.handler === null ? "no handler" : `handler ${queue.handler.function}`
  return {
    key: queue.queue,
    name: queue.queue,
    href: messagesHref(queue.queue),
    summary: `${partitions}, ${formatElapsed(queue.visibilitySeconds)} visibility, ${queue.attempts} attempts, ${formatElapsed(queue.retentionSeconds)} retention, ${handler}`,
  }
}

/** The project's queues, for the schema view. Hidden when there are none or they cannot be read. */
export function QueuesSchemaCard(): React.ReactElement | null {
  const { data } = useQueueListForPanel()
  if (data === null || data.length === 0) return null
  return <DeclaredListCard title="Queues" rows={data.map(queueRow)} />
}
