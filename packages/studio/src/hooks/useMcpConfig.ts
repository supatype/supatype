import { useCallback, useEffect, useState } from "react"
import { useStudioClient } from "../StudioCore.js"
import { studioAuthHeaders } from "../lib/studio-auth-headers.js"
import { useRoleRefusalText } from "../components/RoleGate.js"
import { proxyFailure } from "../lib/role-refusal.js"
import { isMcpConfig, type DisabledOperations, type McpConfig } from "../lib/app-mcp-config.js"
import { bodyMessage, readJson, readJsonObject } from "../lib/json.js"

/** What the app MCP settings page holds: the config, and where a read or a save stands. */
export interface McpConfigState {
  config: McpConfig | null
  loading: boolean
  error: string | null
  retry: () => void
  /** Sends `disabled` as the whole runtime switch; the page shows the server's word on it. */
  save: (disabled: DisabledOperations) => Promise<void>
  saving: boolean
  saveError: string | null
}

/** `GET` and `PATCH /admin/v1/config/mcp`, the narrow-only runtime switch for the app MCP. */
export function useMcpConfig(): McpConfigState {
  const client = useStudioClient()
  const refused = useRoleRefusalText()
  const [config, setConfig] = useState<McpConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const url = `${client.url}/admin/v1/config/mcp`

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetch(url, { headers: studioAuthHeaders(client), credentials: "include" })
      .then(async (r) => { if (!r.ok) throw await proxyFailure(r, refused); return readJson(r, isMcpConfig) })
      .then((next) => { if (!cancelled) setConfig(next) })
      .catch((e: Error) => { if (!cancelled) setError(e.message || "Failed to load") })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [client, refused, url, attempt])

  const save = useCallback(async (disabled: DisabledOperations): Promise<void> => {
    setSaving(true)
    setSaveError(null)
    try {
      const res = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...studioAuthHeaders(client) },
        credentials: "include",
        body: JSON.stringify({ disabled_operations: disabled }),
      })
      if (!res.ok) throw new Error(bodyMessage(await readJsonObject(res)) ?? `${res.status} ${res.statusText}`)
      setConfig((current) => (current === null ? current : { ...current, disabled_operations: disabled }))
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Save failed")
    } finally {
      setSaving(false)
    }
  }, [client, url])

  return { config, loading, error, retry: () => { setAttempt((n) => n + 1) }, save, saving, saveError }
}
