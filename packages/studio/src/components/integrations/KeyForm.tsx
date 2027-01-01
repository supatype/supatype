import React, { useState } from "react"
import type { Connection, PastedKey } from "../../lib/integrations-admin.js"
import type { ConnectionActions } from "../../hooks/useConnectionActions.js"
import { CopyableString } from "../CopyableString.js"
import { ErrorBanner } from "../ErrorBanner.js"
import { Button, Input, Warning } from "../ui.js"
import { FromHostedSite, SiteAddressField, useSiteAddress } from "./SiteAddress.js"

/** A labelled box for a value that is sent once and never shown. */
function SecretField({ id, label, value, onChange }: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
}): React.ReactElement {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block first-letter:uppercase text-[0.8rem] text-muted-foreground">{label}</label>
      <Input id={id} type="password" autoComplete="off" className="font-mono text-xs" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

/** For a project the service cannot reach, such as one on a laptop: how messages are passed on. */
function ListenHelp({ connection }: { connection: Connection }): React.ReactElement {
  const listen = connection.display?.listen
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        The service cannot send messages to this project&apos;s address.
        {listen !== undefined && " Run this command to pass them on. It prints a secret for the second box."}
        {" "}You can connect the key without it.
      </p>
      {listen !== undefined && <CopyableString label="Command" value={listen.replaceAll("{eventsUrl}", connection.eventsUrl)} />}
    </div>
  )
}

/** The typed values. They are kept when the server refuses them, and dropped once it accepts them. */
function useKeyFields({ actions, close }: KeyFormProps, siteStart: string | undefined) {
  const [key, setKey] = useState("")
  const [secret, setSecret] = useState("")
  const { site, setSite } = useSiteAddress(siteStart ?? "")
  const asksSite = siteStart !== undefined
  const incomplete = key.trim() === "" || (asksSite && site.trim() === "")

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    const eventSecret = secret.trim()
    const pasted: PastedKey = { key: key.trim(), ...(eventSecret !== "" && { eventSecret }), ...(asksSite && { siteAddress: site.trim() }) }
    if (incomplete || !(await actions.connect(pasted))) return
    setKey("")
    setSecret("")
    setSite(null)
    close?.onSaved()
  }

  return { key, setKey, secret, setSecret, site, setSite, asksSite, incomplete, submit }
}

export interface KeyFormProps {
  connection: Connection
  actions: ConnectionActions
  /** Set when the form replaces a key: what closes it. */
  close?: { onSaved: () => void; onCancel?: () => void }
}

function EncryptionOff(): React.ReactElement {
  return (
    <Warning>
      <p>The key cannot be kept safely until database encryption is on.</p>
      <p>On a self-hosted server, switch it on with <code>supatype keys encryption --enable</code>.</p>
    </Warning>
  )
}

function SubmitRow({ actions, empty, close }: {
  actions: ConnectionActions
  empty: boolean
  close: KeyFormProps["close"]
}): React.ReactElement {
  const connecting = actions.pending === "connect"
  const label = close === undefined ? "Connect" : "Save new key"
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="submit" variant="primary" disabled={actions.pending !== null || empty}>
        {connecting ? "Connecting…" : label}
      </Button>
      {close?.onCancel !== undefined && <Button type="button" onClick={close.onCancel}>Cancel</Button>}
      {connecting && <span role="status" className="text-xs text-muted-foreground">This can take a few seconds.</span>}
    </div>
  )
}

/** The form itself. `siteStart` is what the site address box starts with, and there is no box without it. */
function KeyFields({ of: props, siteStart }: { of: KeyFormProps; siteStart?: string }): React.ReactElement {
  const { connection, actions, close } = props
  const fields = useKeyFields(props, siteStart)
  const { integration, eventsReachable, details } = connection

  return (
    <form className="space-y-3" onSubmit={(e) => void fields.submit(e)}>
      {close !== undefined && <p className="text-xs text-muted-foreground">The old key keeps working until the new one is accepted.</p>}
      {details?.beforeLeaving !== undefined && <Warning><p>{details.beforeLeaving}</p></Warning>}
      <SecretField id={`${integration}-key`} label={connection.display?.keyName ?? "Key"} value={fields.key} onChange={fields.setKey} />
      {fields.asksSite && <SiteAddressField integration={integration} value={fields.site} onChange={fields.setSite} />}
      {!eventsReachable && (
        <>
          <ListenHelp connection={connection} />
          <SecretField id={`${integration}-event-secret`} label="Message secret (optional)" value={fields.secret} onChange={fields.setSecret} />
        </>
      )}
      {actions.keyError !== null && <ErrorBanner message={actions.keyError} />}
      <SubmitRow actions={actions} empty={fields.incomplete} close={close} />
    </form>
  )
}

export function KeyForm(props: KeyFormProps): React.ReactElement {
  const { encryptionOn, asksSiteAddress, connected } = props.connection
  if (!encryptionOn) return <EncryptionOff />
  // A key that replaces another keeps the address, which has its own place to be changed.
  if (asksSiteAddress !== true || connected) return <KeyFields of={props} />
  return <FromHostedSite>{(start) => <KeyFields of={props} siteStart={start} />}</FromHostedSite>
}
