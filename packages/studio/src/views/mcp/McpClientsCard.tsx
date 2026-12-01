import React, { useCallback, useEffect, useState } from "react"
import { Badge, Card, ConfirmButton, Table, Td, Th } from "../../components/ui.js"
import { ErrorBanner } from "../../components/ErrorBanner.js"
import { useStudioClient } from "../../StudioCore.js"
import { listOAuthClients, revokeOAuthClient, type OAuthClient } from "../../lib/oauth-clients.js"

/** The clients as the card holds them: a list, or why there is none. */
type ClientsState = { status: "loading" } | { status: "failed"; message: string } | { status: "ready"; clients: OAuthClient[] }

function ClientRow({ entry, onRevoke }: { entry: OAuthClient; onRevoke: (id: string) => void }): React.ReactElement {
  const name = entry.client_name ?? entry.client_id
  return (
    <tr className="border-b border-border last:border-0">
      <Td className="font-medium">{name}</Td>
      <Td><Badge variant={entry.registration_type === "manual" ? "blue" : "yellow"}>{entry.registration_type ?? "unknown"}</Badge></Td>
      <Td className="font-mono text-xs break-all">{entry.redirect_uris?.join(", ") ?? ""}</Td>
      <Td className="text-right">
        <ConfirmButton
          size="xs"
          variant="destructive"
          aria-label={`Revoke ${name}`}
          ask={{
            title: `Revoke ${name}?`,
            detail: "The client is removed. An agent using it has to register again, and each person approves it again.",
            answer: "Revoke",
          }}
          act={() => { onRevoke(entry.client_id) }}
        >
          Revoke
        </ConfirmButton>
      </Td>
    </tr>
  )
}

function ClientsBody({ clients, onRevoke }: { clients: OAuthClient[]; onRevoke: (id: string) => void }): React.ReactElement {
  if (clients.length === 0) return <p className="px-4 py-10 text-center text-sm text-muted-foreground">No agent has registered yet.</p>
  return (
    <Table>
      <thead>
        <tr className="border-b border-border bg-muted/40">
          <Th>Client</Th>
          <Th>Registered</Th>
          <Th>Returns to</Th>
          <Th />
        </tr>
      </thead>
      <tbody>{clients.map((c) => <ClientRow key={c.client_id} entry={c} onRevoke={onRevoke} />)}</tbody>
    </Table>
  )
}

/** The card's list, read from the admin OAuth client API, and a revoke that reads it again. */
function useOAuthClients(): { state: ClientsState; revoke: (id: string) => void; revokeError: string | null } {
  const client = useStudioClient()
  const [state, setState] = useState<ClientsState>({ status: "loading" })
  const [revokeError, setRevokeError] = useState<string | null>(null)

  const load = useCallback(() => {
    listOAuthClients(client)
      .then((clients) => { setState({ status: "ready", clients }) })
      .catch((e: Error) => { setState({ status: "failed", message: e.message }) })
  }, [client])

  useEffect(load, [load])

  const revoke = (id: string): void => {
    setRevokeError(null)
    revokeOAuthClient(client, id).then(load).catch((e: Error) => { setRevokeError(e.message) })
  }
  return { state, revoke, revokeError }
}

/**
 * The agents registered with the project's auth server. The server records no resource on a
 * client, so these are the clients of the Studio MCP and the app MCP together.
 */
export function McpClientsCard(): React.ReactElement {
  const { state, revoke, revokeError } = useOAuthClients()
  return (
    <Card className="overflow-x-auto">
      <div className="px-4 py-3 border-b border-border">
        <h2 className="text-sm font-semibold">Connected clients</h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          The auth server does not record which MCP a client was registered for, so this lists every client
          of the project, those of Studio&apos;s MCP too.
        </p>
      </div>
      {revokeError !== null ? <div className="p-3"><ErrorBanner message={`Could not revoke: ${revokeError}`} /></div> : null}
      {state.status === "loading" ? <p className="px-4 py-6 text-sm text-muted-foreground">Loading clients...</p> : null}
      {state.status === "failed" ? <div className="p-3"><ErrorBanner message={`Could not load clients: ${state.message}`} /></div> : null}
      {state.status === "ready" ? <ClientsBody clients={state.clients} onRevoke={revoke} /> : null}
    </Card>
  )
}
