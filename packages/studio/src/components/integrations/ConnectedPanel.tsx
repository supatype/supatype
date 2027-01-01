import React, { useState } from "react"
import { titleOf, type Connection } from "../../lib/integrations-admin.js"
import type { ConnectionActions } from "../../hooks/useConnectionActions.js"
import { formatUtc } from "../../lib/schedule-words.js"
import { Button, ConfirmButton, Warning, type DestructiveQuestion } from "../ui.js"
import { KeyForm } from "./KeyForm.js"
import { SiteAddress } from "./SiteAddress.js"

function disconnectQuestion(connection: Connection): DestructiveQuestion {
  const lost = connection.details?.beforeLeaving
  return {
    title: `Disconnect ${titleOf(connection)}?`,
    detail: (
      <div className="space-y-2">
        <p>Records already copied stay. New payments or changes at the service are no longer followed.</p>
        {lost !== undefined && <p>{lost}</p>}
      </div>
    ),
    answer: "Disconnect",
  }
}

function Facts({ facts }: { facts: readonly { label: string; value: string }[] }): React.ReactElement {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {facts.map((fact) => (
        <React.Fragment key={fact.label}>
          <dt className="text-muted-foreground">{fact.label}</dt>
          <dd className="break-all">{fact.value}</dd>
        </React.Fragment>
      ))}
    </dl>
  )
}

/** Who connected it and when, leaving out whatever is not known. */
function connectedLine(connectedAt: string | undefined, email: string | undefined): string {
  const by = email === undefined ? "" : ` by ${email}`
  const at = connectedAt === undefined ? "" : ` on ${formatUtc(connectedAt)}`
  return `Connected${by}${at}.`
}

function CheckState({ catchUp }: { catchUp: NonNullable<Connection["catchUp"]> }): React.ReactElement {
  const { status, completedAt, nextAt, lastError } = catchUp
  return (
    <>
      <p className="text-xs text-muted-foreground">
        {completedAt === undefined ? "The first copy has not finished yet." : `Last check finished ${formatUtc(completedAt)}.`}
        {status === "running" && " Checking now."}
        {status === "due" && (Date.parse(nextAt) <= Date.now() ? " It starts in a moment." : ` Next check ${formatUtc(nextAt)}.`)}
      </p>
      {lastError !== undefined && <Warning><p>The last check had a problem: {lastError}</p></Warning>}
    </>
  )
}

function NoSecretWarning({ reachable }: { reachable: boolean }): React.ReactElement {
  return (
    <Warning>
      <p>Messages from the service are refused until a secret is set.</p>
      {!reachable && <p>To save one, send the key and the secret together with the Replace key form below.</p>}
    </Warning>
  )
}

/** Check now, Replace key (when its form is not already open) and Disconnect. */
function ConnectionButtons({ connection, actions, onReplace }: {
  connection: Connection
  actions: ConnectionActions
  onReplace?: () => void
}): React.ReactElement {
  const busy = actions.pending !== null
  return (
    <div className="flex flex-wrap gap-2">
      {connection.catchUp !== undefined && (
        <Button disabled={busy} onClick={actions.checkNow}>{actions.pending === "check" ? "Asking…" : "Check now"}</Button>
      )}
      {onReplace !== undefined && <Button disabled={busy} onClick={onReplace}>Replace key</Button>}
      <ConfirmButton variant="destructive" disabled={busy} ask={disconnectQuestion(connection)} act={actions.disconnect}>
        Disconnect
      </ConfirmButton>
    </div>
  )
}

export interface ConnectedPanelProps {
  connection: Connection
  actions: ConnectionActions
  /** The email of whoever connected it, when Studio knows them. */
  email: string | undefined
}

export function ConnectedPanel({ connection, actions, email }: ConnectedPanelProps): React.ReactElement {
  const [replacing, setReplacing] = useState(false)
  const { details, catchUp, eventSecret, eventsReachable } = connection
  // Without a secret, a project the service cannot reach needs the command and both boxes on screen.
  const needsSecret = eventSecret === "none" && !eventsReachable

  return (
    <div className="space-y-3">
      {details?.facts !== undefined && <Facts facts={details.facts} />}
      {connection.asksSiteAddress === true && <SiteAddress connection={connection} actions={actions} />}
      {details?.notices?.map((notice) => <Warning key={notice}><p>{notice}</p></Warning>)}
      {eventSecret === "none" && <NoSecretWarning reachable={eventsReachable} />}
      <p className="text-xs text-muted-foreground">{connectedLine(connection.connectedAt, email)}</p>
      {catchUp !== undefined && <CheckState catchUp={catchUp} />}
      <ConnectionButtons connection={connection} actions={actions} {...(!needsSecret && { onReplace: () => setReplacing(true) })} />
      {(replacing || needsSecret) && (
        <KeyForm
          connection={connection}
          actions={actions}
          close={{ onSaved: () => setReplacing(false), ...(!needsSecret && { onCancel: () => setReplacing(false) }) }}
        />
      )}
    </div>
  )
}
