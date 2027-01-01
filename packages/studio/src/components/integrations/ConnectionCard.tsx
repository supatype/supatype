import React from "react"
import type { Connection } from "../../lib/integrations-admin.js"
import { useConnectionActions } from "../../hooks/useConnectionActions.js"
import { ErrorBanner } from "../ErrorBanner.js"
import { CopyableString } from "../CopyableString.js"
import { Badge, Button, Card } from "../ui.js"
import { ConnectedPanel } from "./ConnectedPanel.js"
import { KeyForm } from "./KeyForm.js"
import { KeySteps } from "./KeySteps.js"
import { Warning } from "./Warning.js"

function Leftover({ address, onDismiss }: { address: string; onDismiss: () => void }): React.ReactElement {
  return (
    <Warning>
      <p>The old address could not be removed at the service. Remove it there by hand.</p>
      <CopyableString label="Old address" value={address} />
      <Button size="xs" onClick={onDismiss}>Dismiss</Button>
    </Warning>
  )
}

export interface ConnectionCardProps {
  connection: Connection
  email: string | undefined
  apply: (answer: Connection) => void
}

function Heading({ connection }: { connection: Connection }): React.ReactElement {
  const { display, details, connected } = connection
  return (
    <div>
      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold text-foreground">{display?.title ?? connection.integration}</h2>
        {connected && details?.badge !== undefined && <Badge variant="blue">{details.badge}</Badge>}
      </div>
      {!connected && display?.summary !== undefined && <p className="text-[0.8rem] text-muted-foreground mt-1">{display.summary}</p>}
    </div>
  )
}

/** One integration: how to connect it, or how its connection stands. */
export function ConnectionCard({ connection, email, apply }: ConnectionCardProps): React.ReactElement {
  const actions = useConnectionActions(connection.integration, apply)
  const { display, connected } = connection
  const title = display?.title ?? connection.integration

  return (
    <Card className="p-4 space-y-3" role="region" aria-label={title}>
      <Heading connection={connection} />
      {actions.error !== null && <ErrorBanner message={actions.error} />}
      {actions.leftover !== null && <Leftover address={actions.leftover} onDismiss={actions.dismissLeftover} />}
      {connected ? (
        <ConnectedPanel connection={connection} actions={actions} email={email} />
      ) : (
        <>
          {display !== undefined && <KeySteps display={display} />}
          <KeyForm connection={connection} actions={actions} />
        </>
      )}
    </Card>
  )
}
