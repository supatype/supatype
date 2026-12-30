import React from "react"
import { Badge, Button, Checkbox, Dialog, TextLink } from "./ui.js"
import { ErrorBanner } from "./ErrorBanner.js"
import { waitingKey } from "../lib/publish-waiting.js"
import type { WaitingChange, WaitingChanges } from "../lib/waiting-changes.js"
import { formatTimestamp } from "../lib/utils.js"

export function changeCount(count: number): string {
  return count === 1 ? "1 change" : `${String(count)} changes`
}

/** What the person is told once publishing ends: how many went out, and how many did not. */
export function batchSummary(published: number, refused: number): string | null {
  if (published === 0 && refused === 0) return null
  const out = `${changeCount(published)} published.`
  return refused === 0 ? out : `${out} ${changeCount(refused)} could not be published.`
}

/** The entries under their model's label, in the order they came. */
function byModel(entries: readonly WaitingChange[]): Array<[string, WaitingChange[]]> {
  const groups = new Map<string, WaitingChange[]>()
  for (const entry of entries) groups.set(entry.model.label, [...(groups.get(entry.model.label) ?? []), entry])
  return [...groups]
}

export interface ListState {
  unticked: ReadonlySet<string>
  refused: Readonly<Record<string, string>>
  busy: boolean
  toggle: (key: string) => void
  open: (entry: WaitingChange) => void
}

function ChangeRow({ entry, list }: { entry: WaitingChange; list: ListState }): React.ReactElement {
  const key = waitingKey(entry)
  const reason = list.refused[key]
  return (
    <li className="py-1.5">
      <div className="flex items-start gap-2">
        <Checkbox
          className="min-w-0 flex-1 items-start text-sm text-foreground"
          checked={!list.unticked.has(key)}
          disabled={list.busy}
          onChange={() => { list.toggle(key) }}
          label={
            <span className="min-w-0 break-words">
              <span className="block">{entry.title}</span>
              <span className="block text-xs text-muted-foreground">Saved {formatTimestamp(entry.savedAt)}</span>
            </span>
          }
        />
        {entry.kind === "new" && <Badge variant="blue">Not on your site yet</Badge>}
        <TextLink className="shrink-0 text-xs" aria-label={`Open ${entry.title}`} onClick={() => { list.open(entry) }}>Open</TextLink>
      </div>
      {reason !== undefined && <p className="pl-6 text-xs text-destructive-text" role="alert">{reason}</p>}
    </li>
  )
}

function ChangeList({ entries, list }: { entries: readonly WaitingChange[]; list: ListState }): React.ReactElement {
  return (
    <div className="max-h-[50vh] overflow-y-auto">
      {byModel(entries).map(([label, group]) => (
        <section key={label} aria-label={label}>
          <h3 className="pt-2 text-xs font-semibold text-foreground">{label}</h3>
          <ul>{group.map((entry) => <ChangeRow key={waitingKey(entry)} entry={entry} list={list} />)}</ul>
        </section>
      ))}
    </div>
  )
}

export interface DialogContents {
  /** Null while the list is being read. */
  changes: WaitingChanges | null
  error: string | null
  /** How the last publish went, in words, or null. */
  summary: string | null
}

export interface DialogAnswers {
  close: () => void
  publish: (entries: WaitingChange[]) => void
}

function DialogBody({ contents: { changes, error, summary }, list }: { contents: DialogContents; list: ListState }): React.ReactElement {
  return (
    <>
      {summary !== null && <p role="status" className="text-foreground">{summary}</p>}
      {error !== null && <ErrorBanner message={error} />}
      {changes === null && error === null && <p>Looking for changes...</p>}
      {changes !== null && changes.entries.length === 0 && <p>Nothing is waiting to be published.</p>}
      {changes !== null && changes.entries.length > 0 && <ChangeList entries={changes.entries} list={list} />}
      {changes?.incomplete === true && <p>There are too many saved versions to look through, so this list may not be complete.</p>}
    </>
  )
}

function DialogButtons({ listed, ticked, busy, answers }: { listed: boolean; ticked: WaitingChange[]; busy: boolean; answers: DialogAnswers }): React.ReactElement {
  return (
    <>
      <Button autoFocus onClick={answers.close}>Close</Button>
      {(listed || busy) && (
        <Button variant="primary" disabled={busy || ticked.length === 0} onClick={() => { answers.publish(ticked) }}>
          {busy ? "Publishing..." : `Publish ${changeCount(ticked.length)}`}
        </Button>
      )}
    </>
  )
}

export function PublishChangesDialog({ contents, list, answers }: {
  contents: DialogContents
  list: ListState
  answers: DialogAnswers
}): React.ReactElement {
  const entries = contents.changes?.entries ?? []
  const ticked = entries.filter((e) => !list.unticked.has(waitingKey(e)))
  return (
    <Dialog title="Publish changes" onDismiss={answers.close} actions={<DialogButtons listed={entries.length > 0} ticked={ticked} busy={list.busy} answers={answers} />}>
      <DialogBody contents={contents} list={list} />
    </Dialog>
  )
}
