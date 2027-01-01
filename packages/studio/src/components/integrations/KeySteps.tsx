import React from "react"
import type { ConnectionDisplay } from "@supatype/types"
import { TableCard, Td, TextLink, Th, tableRowClass } from "../ui.js"

function isHttps(url: string): boolean {
  try {
    return new URL(url).protocol === "https:"
  } catch {
    return false
  }
}

function Permissions({ permissions }: { permissions: NonNullable<ConnectionDisplay["permissions"]> }): React.ReactElement {
  return (
    <TableCard head={<><Th>Name</Th><Th>Level</Th></>}>
      {permissions.map((permission) => (
        <tr key={permission.name} className={tableRowClass(false)}>
          <Td>{permission.name}</Td>
          <Td>{permission.level}</Td>
        </tr>
      ))}
    </TableCard>
  )
}

/** How to make the key at the service: the steps, the page for it and what the key must allow. */
export function KeySteps({ display }: { display: ConnectionDisplay }): React.ReactElement {
  const { steps = [], permissions = [], keyUrl, keyName } = display
  return (
    <div className="space-y-3 text-sm">
      {steps.length > 0 && (
        <ol className="list-decimal pl-5 space-y-1">
          {steps.map((step) => <li key={step}>{step}</li>)}
        </ol>
      )}
      {isHttps(keyUrl) && (
        <p>
          <TextLink href={keyUrl} target="_blank" rel="noopener noreferrer">Make your {keyName}</TextLink>
        </p>
      )}
      {permissions.length > 0 && <Permissions permissions={permissions} />}
    </div>
  )
}
