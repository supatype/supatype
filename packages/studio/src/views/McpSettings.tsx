import React from "react"
import { useStudioClient } from "../StudioCore.js"
import { useConnection } from "../hooks/useConnection.js"
import { useMcpConfig } from "../hooks/useMcpConfig.js"
import type { DisabledOperations } from "../lib/app-mcp-config.js"
import { Button, LoadingSettingsCard } from "../components/ui.js"
import { ErrorBanner } from "../components/ErrorBanner.js"
import { mcpAddresses } from "../lib/mcp-addresses.js"
import { URL_PLACEHOLDER, resolveConnection } from "../lib/resolve-connection.js"
import { McpEndpointsCard } from "./mcp/McpEndpointsCard.js"
import { McpModelsCard, McpToolsCard } from "./mcp/McpModelsCard.js"
import { McpToolDocs } from "./mcp/McpToolDocs.js"
import { McpClientsCard } from "./mcp/McpClientsCard.js"

/** The API URL the app's users reach: the host's own, else the one Studio talks to. */
function usePublicApiUrl(): string {
  const client = useStudioClient()
  const { url } = resolveConnection(useConnection())
  return url === URL_PLACEHOLDER ? client.url : url
}

/**
 * The app MCP's settings: where it answers, what it exposes with the narrow-only switch, and the
 * agents registered with the project.
 */
export function McpSettings(): React.ReactElement {
  const state = useMcpConfig()
  const addresses = mcpAddresses(usePublicApiUrl())
  const { config } = state
  const tools = config?.tools ?? []
  const binding = { disabled: config?.disabled_operations ?? {}, busy: state.saving, onChange: (next: DisabledOperations) => { void state.save(next) } }
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-lg font-semibold">App MCP Settings</h1>
        <p className="text-sm text-muted-foreground mt-1">
          The MCP server your app&apos;s own users connect their agent to, and what it exposes.
        </p>
      </div>
      {state.error !== null ? (
        <div className="flex items-center gap-3">
          <ErrorBanner message={`Failed to load settings: ${state.error}`} />
          <Button size="xs" onClick={state.retry}>Retry</Button>
        </div>
      ) : null}
      {state.saveError !== null ? <ErrorBanner message={`Could not save: ${state.saveError}`} /> : null}
      {state.loading ? <LoadingSettingsCard rows={3} /> : null}
      {config !== null ? (
        <>
          <McpEndpointsCard view={{ enabled: config.enabled, addresses, consentUrl: config.consent_url ?? null }} />
          <McpModelsCard models={config.models} binding={binding} />
          <McpToolsCard tools={tools} binding={binding} />
          <McpToolDocs tools={tools} disabled={config.disabled_operations} />
          <McpClientsCard />
        </>
      ) : null}
    </div>
  )
}
