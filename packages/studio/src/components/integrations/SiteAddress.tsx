import React, { useState } from "react"
import type { Connection } from "../../lib/integrations-admin.js"
import type { ConnectionActions } from "../../hooks/useConnectionActions.js"
import { useHostedSite } from "../../hooks/useHostedSite.js"
import { Button, Input } from "../ui.js"

/** Where people are sent back to after they leave for the service. */
export function SiteAddressField({ integration, value, onChange }: {
  integration: string
  value: string
  onChange: (value: string) => void
}): React.ReactElement {
  const id = `${integration}-site-address`
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-[0.8rem] text-muted-foreground">Your site address</label>
      <Input id={id} inputMode="url" autoComplete="url" placeholder="https://shop.example.com" value={value}
        aria-describedby={`${id}-help`} onChange={(e) => onChange(e.target.value)} />
      <p id={`${id}-help`} className="text-xs text-muted-foreground">People are sent back here afterwards. You can change it later.</p>
    </div>
  )
}

/** What the address box holds: what was typed, or else the address it starts with. */
export function useSiteAddress(start: string): { site: string; setSite: (value: string | null) => void } {
  const [typed, setSite] = useState<string | null>(null)
  return { site: typed ?? start, setSite }
}

/** Gives a form the hosted site's address to start with. Only for a form with none, as looking it up asks the host. */
export function FromHostedSite({ children }: { children: (start: string) => React.ReactElement }): React.ReactElement {
  return children(useHostedSite() ?? "")
}

interface SiteAddressProps {
  connection: Connection
  actions: ConnectionActions
}

function SiteAddressForm({ of: { connection, actions }, start, onClose }: {
  of: SiteAddressProps
  start: string
  onClose?: () => void
}): React.ReactElement {
  const { site, setSite } = useSiteAddress(start)
  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    if (await actions.saveSite(site.trim())) onClose?.()
  }
  return (
    <form className="space-y-3" onSubmit={(e) => void submit(e)}>
      <SiteAddressField integration={connection.integration} value={site} onChange={setSite} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={actions.pending !== null || site.trim() === ""}>
          {actions.pending === "site" ? "Saving…" : "Save address"}
        </Button>
        {onClose !== undefined && <Button type="button" onClick={onClose}>Cancel</Button>}
      </div>
    </form>
  )
}

/** The address a connection has, with a way to change it. The form is open while it has none. */
export function SiteAddress(props: SiteAddressProps): React.ReactElement {
  const [editing, setEditing] = useState(false)
  const { siteAddress } = props.connection
  if (siteAddress === undefined) return <FromHostedSite>{(start) => <SiteAddressForm of={props} start={start} />}</FromHostedSite>
  if (editing) return <SiteAddressForm of={props} start={siteAddress} onClose={() => setEditing(false)} />
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">Your site address</span>
      <span className="break-all">{siteAddress}</span>
      <Button size="xs" disabled={props.actions.pending !== null} onClick={() => setEditing(true)}>Change</Button>
    </div>
  )
}
