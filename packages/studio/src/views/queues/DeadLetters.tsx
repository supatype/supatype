import React, { useState } from "react"
import { EmptyState } from "../../components/EmptyState.js"
import { ErrorBanner } from "../../components/ErrorBanner.js"
import { JsonValue } from "../../components/JsonValue.js"
import { Button, ConfirmButton, LoadingRows, Notice, Pager, TableCard, Td, Th, tableRowClass } from "../../components/ui.js"
import { useContentWriteOffered } from "../../hooks/useContentWriteOffered.js"
import { deadLetters, useDeadLetterActions, type DeadLetterActions } from "../../hooks/useDeadLetterActions.js"
import { useDeadLetters, type DeadPage } from "../../hooks/useQueues.js"
import { QUEUES_PAGE_SIZE, type DeadLetter, type QueueConfig } from "../../lib/queues.js"
import { QueuePage } from "./shared.js"

/** What one row or the whole list may do: nothing for a role that reads only. */
interface Writes {
  queue: string
  actions: DeadLetterActions
}

function deleteQuestion(queue: string, count: number): { title: string; detail: string; answer: string } {
  return {
    title: `Delete ${deadLetters(count)} from ${queue}?`,
    detail: "A deleted message is gone. This cannot be undone.",
    answer: `Delete ${deadLetters(count)}`,
  }
}

function RowActions({ letter, writes }: { letter: DeadLetter; writes: Writes }): React.ReactElement {
  const { actions, queue } = writes
  return (
    <Td>
      <div className="flex items-center gap-1.5">
        {!letter.gone && (
          <Button size="xs" aria-label={`Requeue ${letter.id}`} disabled={actions.busy} onClick={() => actions.requeue(letter.id)}>Requeue</Button>
        )}
        <ConfirmButton size="xs" variant="ghost" aria-label={`Delete ${letter.id}`} disabled={actions.busy} ask={deleteQuestion(queue, 1)} act={() => actions.remove(letter.id)}>
          Delete
        </ConfirmButton>
      </div>
    </Td>
  )
}

function DeadLine({ letter, writes }: { letter: DeadLetter; writes: Writes | null }): React.ReactElement {
  return (
    <tr className={tableRowClass(true)}>
      <Td className="font-mono text-xs whitespace-nowrap">{letter.id}</Td>
      <Td>{letter.gone ? <span className="text-xs text-muted-foreground">no message left</span> : <JsonValue value={letter.message} />}</Td>
      <Td className="text-sm">{letter.reason}</Td>
      <Td className="tabular-nums">{letter.attempts}</Td>
      <Td className="text-xs text-muted-foreground whitespace-nowrap">{letter.diedAt}</Td>
      {writes !== null && <RowActions letter={letter} writes={writes} />}
    </tr>
  )
}

function AllActions({ data, writes }: { data: DeadPage; writes: Writes }): React.ReactElement {
  const { actions, queue } = writes
  const ask = {
    title: `Requeue ${deadLetters(data.total)} on ${queue}?`,
    detail: "Each is sent again as a new message, and its handler or worker runs it again.",
    answer: `Requeue ${deadLetters(data.total)}`,
  }
  return (
    <div className="flex items-center gap-2">
      <ConfirmButton variant="primary" disabled={actions.busy} ask={ask} act={() => actions.requeueAll(data)}>Requeue all</ConfirmButton>
      <ConfirmButton variant="destructive" disabled={actions.busy} ask={deleteQuestion(queue, data.total)} act={() => actions.removeAll(data)}>
        Delete all
      </ConfirmButton>
    </div>
  )
}

interface Listed {
  data: DeadPage
  page: number
  busy: boolean
}

function DeadTable({ listed, writes, onPage }: { listed: Listed; writes: Writes | null; onPage: (page: number) => void }): React.ReactElement {
  const { data, page, busy } = listed
  if (data.total === 0) return <EmptyState title="No dead letters" description="A message lands here when it has failed on every attempt." />
  return (
    <div className="space-y-3">
      {writes !== null && <AllActions data={data} writes={writes} />}
      <TableCard head={<><Th>Id</Th><Th>Message</Th><Th>Reason</Th><Th>Attempts</Th><Th>Died</Th>{writes !== null && <Th />}</>}>
        {data.letters.map((letter) => <DeadLine key={letter.id} letter={letter} writes={writes} />)}
      </TableCard>
      <Pager at={{ page, pageSize: QUEUES_PAGE_SIZE, total: data.total }} onPage={onPage} busy={busy} />
    </div>
  )
}

function DeadList({ queue }: { queue: string }): React.ReactElement {
  const [page, setPage] = useState(0)
  const { data, loading, error, refetch } = useDeadLetters(queue, page)
  const actions = useDeadLetterActions(queue, refetch)
  const writes = useContentWriteOffered() ? { queue, actions } : null
  return (
    <div className="space-y-3">
      {actions.error !== null && <ErrorBanner message={actions.error} />}
      {actions.done !== null && <Notice>{actions.done}</Notice>}
      {error !== null && <ErrorBanner message={error} onRetry={refetch} />}
      {data === null ? (error === null && <LoadingRows />) : <DeadTable listed={{ data, page, busy: loading }} writes={writes} onPage={setPage} />}
    </div>
  )
}

function deadOf(queue: QueueConfig): React.ReactElement {
  return <DeadList queue={queue.queue} />
}

export function QueuesDeadLetters(): React.ReactElement {
  return <QueuePage title="Dead letters">{deadOf}</QueuePage>
}
