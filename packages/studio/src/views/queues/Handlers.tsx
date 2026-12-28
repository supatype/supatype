import React from "react"
import { Button, TableCard, Td, TextLink, Th, tableRowClass } from "../../components/ui.js"
import { useQueueListForPanel } from "../../hooks/useQueues.js"
import { queueJobName, type QueueConfig } from "../../lib/queues.js"
import { messagesHref } from "./shared.js"

/** Which job's history is open, and the click that opens or closes one. */
export interface HistoryControl {
  selected: string | null
  onHistory: (name: string) => void
}

function HandlerLine({ queue, control }: { queue: QueueConfig; control: HistoryControl }): React.ReactElement {
  const job = queueJobName(queue.queue)
  const open = control.selected === job
  return (
    <tr className={tableRowClass(true)}>
      <Td className="font-medium font-mono">{job}</Td>
      <Td className="font-mono text-xs">{queue.handler?.function}</Td>
      <Td><TextLink to={messagesHref(queue.queue)}>{queue.queue}</TextLink></Td>
      <Td>
        <Button size="xs" variant={open ? "primary" : "secondary"} onClick={() => control.onHistory(job)}>
          {open ? "Hide history" : "History"}
        </Button>
      </Td>
    </tr>
  )
}

/** The declared queue handlers, whose runs are stored beside the timed jobs'. */
export function QueueHandlers({ control }: { control: HistoryControl }): React.ReactElement | null {
  const { data } = useQueueListForPanel()
  const handled = data?.filter((queue) => queue.handler !== null) ?? []
  if (handled.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-sm font-medium text-foreground">Queue handlers</h2>
      <TableCard head={<><Th>Job</Th><Th>Function</Th><Th>Queue</Th><Th /></>}>
        {handled.map((queue) => <HandlerLine key={queue.queue} queue={queue} control={control} />)}
      </TableCard>
    </div>
  )
}
