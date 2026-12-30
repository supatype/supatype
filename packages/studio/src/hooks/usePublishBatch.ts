import { useState } from "react"
import { useAdminClient } from "./useAdminClient.js"
import { contentChanged } from "../lib/content-changes.js"
import { publishWaiting, waitingKey } from "../lib/publish-waiting.js"
import type { WaitingChange } from "../lib/waiting-changes.js"

export interface BatchOutcome {
  running: boolean
  /** The keys of the entries that went live. */
  published: ReadonlySet<string>
  /** Why each refused entry is not live, by key. */
  refused: Readonly<Record<string, string>>
}

export interface PublishBatch extends BatchOutcome {
  run: (entries: readonly WaitingChange[]) => void
  /** Forgets the last outcome. Not while one is running. */
  reset: () => void
}

const IDLE: BatchOutcome = { running: false, published: new Set(), refused: {} }

function withResult(now: BatchOutcome, key: string, refused: string | null): BatchOutcome {
  if (refused !== null) return { ...now, refused: { ...now.refused, [key]: refused } }
  return { ...now, published: new Set([...now.published, key]) }
}

/** Publishing the chosen entries. `finished` hears the keys that went live, once all are done. */
export function usePublishBatch(finished: (published: ReadonlySet<string>) => void): PublishBatch {
  const client = useAdminClient()
  const [outcome, setOutcome] = useState<BatchOutcome>(IDLE)

  const run = (entries: readonly WaitingChange[]): void => {
    setOutcome({ ...IDLE, running: true })
    const published = new Set<string>()
    void publishWaiting(client, entries, (entry, refused) => {
      if (refused === null) published.add(waitingKey(entry))
      setOutcome((now) => withResult(now, waitingKey(entry), refused))
    }).then(() => {
      setOutcome((now) => ({ ...now, running: false }))
      if (published.size === 0) return
      contentChanged("bulk-publish")
      finished(published)
    })
  }
  const reset = (): void => { setOutcome((now) => (now.running ? now : IDLE)) }
  return { ...outcome, run, reset }
}
