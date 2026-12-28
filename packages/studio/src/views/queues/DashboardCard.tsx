import React from "react"
import { DeclaredStatusCard } from "../../components/Declared.js"
import { TextLink } from "../../components/ui.js"
import { useQueueStatsForPanel } from "../../hooks/useQueues.js"
import type { QueueStats } from "../../lib/queues-api.js"
import { deadLettersHref, messagesHref } from "./shared.js"

function QueueLine({ row }: { row: QueueStats }): React.ReactElement {
  return (
    <div className="flex items-baseline justify-between gap-2 text-sm">
      <TextLink to={messagesHref(row.queue)} className="font-medium">{row.queue}</TextLink>
      <span className="text-xs text-muted-foreground">
        {row.waiting.toLocaleString("en-GB")} waiting
        {row.dead > 0 && <TextLink to={deadLettersHref(row.queue)} className="ml-2">{row.dead.toLocaleString("en-GB")} dead</TextLink>}
      </span>
    </div>
  )
}

/**
 * Each queue's backlog and dead letters, for the Dashboard beside the topics card. Hidden when the
 * project has no queues, or their counts cannot be read.
 */
export function QueuesCard(): React.ReactElement | null {
  const { data } = useQueueStatsForPanel()
  if (data === null || data.length === 0) return null
  const failing = data.filter((row) => row.dead > 0).length
  const words = failing === 0 ? "no dead letters" : `${failing} of ${data.length} with dead letters`
  return (
    <DeclaredStatusCard status={{ title: "Queues", failing: failing > 0, words }}>
      {data.map((row) => <QueueLine key={row.queue} row={row} />)}
    </DeclaredStatusCard>
  )
}
