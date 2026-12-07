/**
 * Which tables a client has written to, so a read of one can read again.
 *
 * A write through `useMutation` tells every `useQuery` of that table, under the same client, that
 * what it holds is out of date. Reads drawn after the write read fresh anyway, unless they asked for
 * the client's cache, which is cleared with the notice.
 */

type Listener = () => void

const listeners = new WeakMap<object, Map<string, Set<Listener>>>()

/** Calls `listener` whenever `client` has written to `table`; returns what stops it. */
export function onTableWritten(client: object, table: string, listener: Listener): () => void {
  const byTable = listeners.get(client) ?? new Map<string, Set<Listener>>()
  listeners.set(client, byTable)
  const set = byTable.get(table) ?? new Set<Listener>()
  byTable.set(table, set)
  set.add(listener)
  return () => { set.delete(listener) }
}

/** Says that `client` wrote to `table`. */
export function tableWritten(client: object, table: string): void {
  for (const listener of [...(listeners.get(client)?.get(table) ?? [])]) listener()
}
