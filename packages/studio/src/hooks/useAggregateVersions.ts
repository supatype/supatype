import { useCallback, useEffect, useState } from "react"
import type { VersionSummary } from "@supatype/client"
import type { ModelConfig } from "../config.js"
import { aggregateKeyRefusal, fetchVersionList } from "../lib/aggregate-versions.js"
import { useAdminClient } from "./useAdminClient.js"

/** A record's versions, newest first, read through the version functions. */
export interface AggregateVersions {
  versions: VersionSummary[]
  loading: boolean
  /** Why they could not be read, or null. */
  error: string | null
  /** Read them again. */
  reload(): Promise<void>
}

/** Reads the history of a record of a model that keeps versions without drafts. A record the version functions cannot name gives the reason as `error`. */
export function useAggregateVersions(model: ModelConfig, recordId: string): AggregateVersions {
  const client = useAdminClient()
  const [versions, setVersions] = useState<VersionSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    const refusal = aggregateKeyRefusal(model)
    if (refusal !== null) {
      setError(refusal)
      setLoading(false)
      return
    }
    setLoading(true)
    const result = await fetchVersionList(client, model, recordId)
    setVersions(result.data ?? [])
    setError(result.error)
    setLoading(false)
  }, [client, model, recordId])

  useEffect(() => {
    void reload()
  }, [reload])

  return { versions, loading, error, reload }
}
