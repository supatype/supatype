import React, { useContext, useEffect, useRef, useState } from "react"
import { Button } from "./ui.js"
import { batchSummary, changeCount, PublishChangesDialog, type ListState } from "./PublishChangesDialog.js"
import { AdminConfigContext } from "../hooks/useAdminConfig.js"
import { useStudioNavigate } from "../hooks/usePlaces.js"
import { useStudioCapability } from "../hooks/useStudioCapability.js"
import { usePublishBatch, type PublishBatch } from "../hooks/usePublishBatch.js"
import { useWaitingChanges, type Waiting } from "../hooks/useWaitingChanges.js"
import { contentWriteOffered } from "../lib/capability-offers.js"
import { waitingKey } from "../lib/publish-waiting.js"
import { recordHref } from "../lib/record-key.js"
import { isDraftModel, type WaitingChange, type WaitingChanges } from "../lib/waiting-changes.js"

export interface PublishChangesButtonProps {
  /** Move it on to have the list read again. */
  refreshKey?: string | number | undefined
  /** Called once a publish ends with at least one record now live. */
  onPublished?: (() => void) | undefined
  /** Opens a record, given its Studio route. Studio navigates there when absent. */
  onOpen?: ((path: string) => void) | undefined
  /** Told the schema names of the models with an edit waiting, each time that list is read and differs. */
  onWaiting?: ((models: string[]) => void) | undefined
}

/** The dialog while it is up: the list as it was read on opening, so nothing changes under the person. */
function useListing(waiting: Waiting, batch: PublishBatch) {
  const [shown, setShown] = useState<{ changes: WaitingChanges | null } | null>(null)
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set())
  const open = (): void => {
    // A publish under way, or one with refusals to read, is shown as it was left.
    if (batch.running) { setShown((now) => now ?? { changes: waiting.changes }); return }
    batch.reset()
    setUnticked(new Set())
    setShown({ changes: null })
    void waiting.refresh().then((read) => {
      setShown((now) => (now === null ? null : { changes: read ?? waiting.changes }))
    })
  }
  const toggle = (key: string): void => {
    setUnticked((now) => new Set(now.has(key) ? [...now].filter((k) => k !== key) : [...now, key]))
  }
  const changes = shown?.changes ?? null
  const listed = changes === null ? null : { ...changes, entries: changes.entries.filter((e) => !batch.published.has(waitingKey(e))) }
  return { up: shown !== null, listed, unticked, toggle, open, close: () => { setShown(null) } }
}

/** What the dialog's rows are told: what is ticked and refused, and what ticking and opening do. */
function useListState(listing: ReturnType<typeof useListing>, batch: PublishBatch, onOpen: PublishChangesButtonProps["onOpen"]): ListState {
  const navigate = useStudioNavigate()
  const open = (entry: WaitingChange): void => {
    listing.close()
    const path = recordHref(entry.model, entry.recordId)
    if (onOpen !== undefined) onOpen(path)
    else navigate(path)
  }
  return { unticked: listing.unticked, refused: batch.refused, busy: batch.running, toggle: listing.toggle, open }
}

function triggerLabel(running: boolean, count: number): string {
  if (running) return "Publishing..."
  return count === 0 ? "Publish changes" : `Publish ${changeCount(count)}`
}

/** Tells the host which models are waiting, once the list is in and whenever their names change. */
function useTellWaiting(changes: WaitingChanges | null, onWaiting: PublishChangesButtonProps["onWaiting"]): void {
  const names = changes === null ? null : [...new Set(changes.entries.map((e) => e.model.name))].sort()
  const latest = useRef({ names, onWaiting })
  latest.current = { names, onWaiting }
  const key = names?.join()
  useEffect(() => {
    const { names: now, onWaiting: tell } = latest.current
    if (now !== null) tell?.(now)
  }, [key])
}

function PublishChanges({ refreshKey, onPublished, onOpen, onWaiting }: PublishChangesButtonProps): React.ReactElement | null {
  const waiting = useWaitingChanges(refreshKey)
  useTellWaiting(waiting.changes, onWaiting)
  const batch = usePublishBatch((published) => {
    waiting.drop(published)
    void waiting.refresh()
    onPublished?.()
  })
  const listing = useListing(waiting, batch)
  const trigger = useRef<HTMLButtonElement>(null)
  const count = waiting.changes?.entries.length ?? 0
  const summary = batch.running ? null : batchSummary(batch.published.size, Object.keys(batch.refused).length)
  const close = (): void => {
    listing.close()
    trigger.current?.focus()
  }
  const list = useListState(listing, batch, onOpen)
  const offered = count > 0 || batch.running || listing.up || (waiting.changes === null && waiting.error !== null)
  return (
    <>
      {summary !== null && !listing.up && <span role="status" className="text-xs text-muted-foreground">{summary}</span>}
      {offered && (
        <Button ref={trigger} type="button" variant="primary" size="sm" onClick={listing.open}>
          {triggerLabel(batch.running, count)}
        </Button>
      )}
      {listing.up && (
        <PublishChangesDialog
          contents={{ changes: listing.listed, error: waiting.error, summary }}
          list={list}
          answers={{ close, publish: batch.run }}
        />
      )}
    </>
  )
}

/** Only for someone who may write content and sees unpublished work, as the publish panel is. */
function ForWriters(props: PublishChangesButtonProps): React.ReactElement | null {
  const capability = useStudioCapability()
  if (!contentWriteOffered(capability) || !capability.seesDrafts) return null
  return <PublishChanges {...props} />
}

/**
 * "Publish 3 changes": every saved edit waiting to go out, listed, and published together. Draws
 * nothing while nothing is waiting. A view that works on content places it; it asks nothing of a
 * project with no drafts.
 */
export function PublishChangesButton(props: PublishChangesButtonProps): React.ReactElement | null {
  const config = useContext(AdminConfigContext)
  if (config === null || !config.models.some(isDraftModel)) return null
  return <ForWriters {...props} />
}
