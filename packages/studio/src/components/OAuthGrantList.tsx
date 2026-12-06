import React from "react"
import type { OAuthClientInfo } from "@supatype/client"
import { CONNECTED_APPS_TEXT, CONSENT_TEXT, clientIdentity, describeScopes, grantTitle, redirectHost, shortDate } from "@supatype/client/bindings"
import { EmptyState } from "./EmptyState.js"
import type { ConsentOrg } from "./ConsentOrgPicker.js"
import { Badge, Button, TableCard, Td, Th, tableRowClass } from "./ui.js"
import { parseGrantScope } from "../lib/mcp-grant-scope.js"

/** One approved connection, as the account's grant list shows it. */
export interface OAuthGrantRow {
  id: string
  client: OAuthClientInfo
  /** Where the client sends the browser; its host is what a person can recognise. */
  redirectUri: string
  /** The granted scope string, such as `mcp:read org:<id>`. */
  scope: string
  grantedAt: string
}

export interface RevokeControl {
  onRevoke(grantId: string): void
  /** Grant ids whose revoke is in flight. */
  pending?: readonly string[]
}

export interface OAuthGrantListProps {
  grants: readonly OAuthGrantRow[]
  /** The person's organisations, to turn the ids in each grant into names. */
  organisations: readonly ConsentOrg[]
  revoke: RevokeControl
}

function TrustBadge({ client }: { client: OAuthClientInfo }): React.ReactElement {
  const { host, unverified } = clientIdentity(client)
  if (unverified) return <Badge variant="yellow">{CONSENT_TEXT.unverifiedBadge}</Badge>
  return host === null ? <Badge variant="green">Verified</Badge> : <Badge variant="outline">Identified by address</Badge>
}

function orgNames(scope: string, organisations: readonly ConsentOrg[]): string {
  const names = new Map(organisations.map((org) => [org.id, org.name]))
  return parseGrantScope(scope).orgIds.map((id) => names.get(id) ?? id).join(", ")
}

function accessWords(scope: string): string {
  return describeScopes([parseGrantScope(scope).readOnly ? "mcp:read" : "mcp:write"]).join(", ")
}

function GrantRow({ grant, organisations, revoke }: { grant: OAuthGrantRow; organisations: readonly ConsentOrg[]; revoke: RevokeControl }): React.ReactElement {
  const title = grantTitle({ client: grant.client, scopes: [], grantedAt: grant.grantedAt })
  const pending = revoke.pending?.includes(grant.id) === true
  return (
    <tr className={tableRowClass(false)}>
      <Td className="space-x-2">
        <span className="font-medium text-foreground">{title}</span>
        <TrustBadge client={grant.client} />
      </Td>
      <Td className="text-muted-foreground">{redirectHost(grant.redirectUri)}</Td>
      <Td className="text-muted-foreground">{orgNames(grant.scope, organisations)}</Td>
      <Td className="text-muted-foreground">{accessWords(grant.scope)}</Td>
      <Td className="text-muted-foreground">{shortDate(grant.grantedAt)}</Td>
      <Td>
        <Button type="button" variant="destructive" aria-label={`Revoke ${title}`} disabled={pending} onClick={() => revoke.onRevoke(grant.id)}>
          {pending ? CONNECTED_APPS_TEXT.revoking : CONNECTED_APPS_TEXT.revoke}
        </Button>
      </Td>
    </tr>
  )
}

const HEAD = (
  <>
    <Th>{CONNECTED_APPS_TEXT.columnApp}</Th>
    <Th>Redirects to</Th>
    <Th>Organisations</Th>
    <Th>{CONNECTED_APPS_TEXT.columnAccess}</Th>
    <Th>{CONNECTED_APPS_TEXT.columnGranted}</Th>
    <Th><span className="sr-only">Actions</span></Th>
  </>
)

/** The apps a person has approved on their account, each with a Revoke button. It fetches nothing. */
export function OAuthGrantList({ grants, organisations, revoke }: OAuthGrantListProps): React.ReactElement {
  if (grants.length === 0) return <EmptyState title={CONNECTED_APPS_TEXT.appsEmpty} />
  return (
    <TableCard head={HEAD}>
      {grants.map((grant) => (
        <GrantRow key={grant.id} grant={grant} organisations={organisations} revoke={revoke} />
      ))}
    </TableCard>
  )
}
