/**
 * Outside services that need one key from the project's owner: paste it, see how the connection
 * stands, replace it or disconnect. Which services there are comes from the server.
 */

import React from "react"
import { ConnectionCard } from "../components/integrations/ConnectionCard.js"
import { EmptyState } from "../components/EmptyState.js"
import { ErrorBanner } from "../components/ErrorBanner.js"
import { LoadingRows, PageHeader } from "../components/ui.js"
import { useConnections } from "../hooks/useConnections.js"
import { useStudioMembers } from "../hooks/useStudioMembers.js"

export function Integrations(): React.ReactElement {
  const { connections, error, reload, apply } = useConnections()
  const { members } = useStudioMembers()
  // A cloud account has no email here, and someone since removed is not listed: both are left out.
  const emailOf = (userId: string | undefined): string | undefined =>
    members.find((member) => member.userId === userId && member.email !== "")?.email

  if (connections === null) {
    return error === null ? <LoadingRows /> : <ErrorBanner message={error} onRetry={reload} />
  }
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Integrations" />
      {error !== null && <ErrorBanner message={error} onRetry={reload} />}
      {connections.length === 0 && (
        <EmptyState
          title="Nothing to connect"
          description="No integration in this project takes a key. Add one in the project's integrations/ folder."
        />
      )}
      {connections.map((connection) => (
        <ConnectionCard key={connection.integration} connection={connection} email={emailOf(connection.connectedBy)} apply={apply} />
      ))}
    </div>
  )
}
