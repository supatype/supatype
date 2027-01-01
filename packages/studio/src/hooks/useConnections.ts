import { useCallback, useRef, useState } from "react"
import { useStudioClient } from "../StudioCore.js"
import { fetchConnections, isChecking, type Connection } from "../lib/integrations-admin.js"
import { useApiQuery } from "./useApiQuery.js"
import { useInterval } from "./useTabActivity.js"

export const CHECKING_REFRESH_MS = 3000

export interface Connections {
  connections: Connection[] | null
  error: string | null
  reload: () => void
  /** Shows what a change answered with, then reads the list again. */
  apply: (answer: Connection) => void
}

/** Answers to changes, shown over the list they were made against until a newer one arrives. */
interface Answers {
  over: Connection[] | null
  byName: ReadonlyMap<string, Connection>
}

/** The list with the answers to changes laid over it, and the way to add one. */
function useAnswered(data: Connection[] | null, reread: () => void): [Connection[] | null, (answer: Connection) => void] {
  const [answers, setAnswers] = useState<Answers>({ over: null, byName: new Map() })
  const latest = useRef(data)
  latest.current = data

  const apply = useCallback((answer: Connection) => {
    const over = latest.current
    setAnswers((before) => ({
      over,
      byName: new Map([...(before.over === over ? before.byName : []), [answer.integration, answer]]),
    }))
    reread()
  }, [reread])

  const shown = data === null || answers.over !== data
    ? data
    : data.map((connection) => answers.byName.get(connection.integration) ?? connection)
  return [shown, apply]
}

/** The project's connections, read again every few seconds while one is being checked. */
export function useConnections(): Connections {
  const client = useStudioClient()
  const { data, error, loading, refetch } = useApiQuery<Connection[]>(() => fetchConnections(client), [client])
  const [connections, apply] = useAnswered(data, refetch)
  const checking = connections?.some((connection) => isChecking(connection)) === true

  // A tick while a read is still out would throw that read away, so a slow server would never land one.
  useInterval(() => { if (!loading) refetch() }, checking ? CHECKING_REFRESH_MS : null)

  return { connections, error, reload: refetch, apply }
}
