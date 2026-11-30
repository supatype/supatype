import React from "react"
import { Badge, Card, Table } from "../../components/ui.js"
import type { McpAddresses } from "../../lib/mcp-addresses.js"
import { CopyRow } from "../auth/CopyRow.js"

/** What the endpoints card says: whether the schema turned the app MCP on, where it answers, and the page its users approve on. */
export interface EndpointsView {
  enabled: boolean
  addresses: McpAddresses
  /** The project's own approval page, when the server reports one; else the default. */
  consentUrl: string | null
}

/** On or off, then the endpoint, its discovery document and the approval page, each with a copy button. */
export function McpEndpointsCard({ view }: { view: EndpointsView }): React.ReactElement {
  const { enabled, addresses, consentUrl } = view
  return (
    <Card>
      <div className="px-4 py-3 border-b border-border flex items-center justify-between">
        <h2 className="text-sm font-semibold">Endpoint</h2>
        <Badge variant={enabled ? "green" : "outline"}>{enabled ? "On" : "Off"}</Badge>
      </div>
      <p className="px-4 pt-3 text-xs text-muted-foreground">
        {enabled
          ? "Your app's users can connect their agent here and act on their own data under your access rules."
          : <>The app MCP is off. Set <code className="font-mono">mcp.app.enabled</code> to true in <code className="font-mono">supatype.config.ts</code> and run <code className="font-mono">supatype push</code>.</>}
      </p>
      <Table>
        <tbody>
          <CopyRow label="Endpoint" value={addresses.app} />
          <CopyRow label="Metadata" value={addresses.appMetadata} />
          <CopyRow label="Approval page" value={consentUrl ?? addresses.appConsentDefault} />
        </tbody>
      </Table>
    </Card>
  )
}
