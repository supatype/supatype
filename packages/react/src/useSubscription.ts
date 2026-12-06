"use client"

import { useEffect, useRef, useState } from "react"
import type { RealtimeEvent, RealtimePayload, ChannelStatus } from "@supatype/client"
import { useSupatype } from "./context.js"

export type SubscriptionStatus = ChannelStatus

export interface UseSubscriptionOptions<TRow> {
  /** Postgres event to listen for. Defaults to "*" (all events). */
  event?: RealtimeEvent | undefined
  /** Table to listen on. Defaults to the channel name. */
  table?: string | undefined
  /** PostgREST filter expression (e.g. "id=eq.1"). */
  filter?: string | undefined
  /** Schema to listen on. Defaults to "public". */
  schema?: string | undefined
  /** Called on every change event matching the subscription. */
  callback: (payload: RealtimePayload<TRow>) => void
  /**
   * Called when the server says it skipped changes on this subscription: it could not read them
   * from the database and moved on, so what the component shows may be stale. The hook holds no
   * rows, so read the data again here, for example by refetching the query. The status is unchanged.
   */
  onChangesSkipped?: (() => void) | undefined
  /** Set to false to hold no subscription (for a screen that listens only when asked to). Default true. */
  enabled?: boolean | undefined
}

export interface UseSubscriptionResult {
  /** Current subscription status. */
  status: SubscriptionStatus
  /**
   * Why the server refused the subscription, such as a table that does not exist, while the status
   * is CHANNEL_ERROR; null otherwise.
   */
  error: Error | null
}

/**
 * Subscribe to real-time row changes on a table.
 *
 * @example
 * ```tsx
 * useSubscription<Post>('posts-channel', {
 *   event: 'INSERT',
 *   table: 'posts',
 *   callback: (payload) => console.log('New post:', payload.new),
 * })
 * ```
 */
export function useSubscription<TRow = Record<string, unknown>>(
  channelName: string,
  opts: UseSubscriptionOptions<TRow>,
): UseSubscriptionResult {
  const client = useSupatype()
  const [result, setResult] = useState<UseSubscriptionResult>({ status: "SUBSCRIBING", error: null })

  // Stable refs so the effect doesn't re-run when a callback reference changes
  const callbackRef = useRef(opts.callback)
  callbackRef.current = opts.callback
  const skippedRef = useRef(opts.onChangesSkipped)
  skippedRef.current = opts.onChangesSkipped

  const enabled = opts.enabled !== false
  useEffect(() => {
    if (!enabled) return undefined
    const channel = client.realtime
      .channel<TRow>(channelName)
      .on(
        "postgres_changes",
        {
          event: opts.event ?? "*",
          ...(opts.schema !== undefined && { schema: opts.schema }),
          ...(opts.table !== undefined && { table: opts.table }),
          ...(opts.filter !== undefined && { filter: opts.filter }),
        },
        (payload) => callbackRef.current(payload),
      )
      .onChangesSkipped(() => skippedRef.current?.())
      // The reason travels with the status it explains (N-FF5), so the two never disagree. The same
      // answer keeps the same object, so React bails out of a render as it did for a bare status.
      .subscribe((status, err) => {
        const error = err ?? null
        setResult((prev) => (prev.status === status && prev.error === error ? prev : { status, error }))
      })

    return () => {
      channel.unsubscribe()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, channelName, enabled, opts.event, opts.schema, opts.table, opts.filter])

  return result
}
