import React, { useMemo } from "react"
import type { OAuthClientInfo } from "@supatype/client"
import { CONNECTED_APPS_TEXT, CONSENT_TEXT, clientTrust, describeScopes, grantTitle, redirectHost, shortDate } from "@supatype/client/bindings"
import { EmptyState } from "./EmptyState.js"
import type { ConsentOrg } from "./ConsentOrgPicker.js"
import { Badge, Button, TableCard, Td, Th, tableRowClass } from "./ui.js"
import { DEPLOY_NOTE, DEPLOY_SCOPE, grantAccessScope, parseGrantScope, type GrantScope } from "../lib/mcp-grant-scope.js"

/** One approved connection, as the account's grant list shows it. */
export interface OAuthGrantRow {
  id: string
  client: OAuthClientInfo
  /** Where the client sends the browser; its host is what a person can recognise. */
  redirectUri?: string
  /** A short line shown under the app name, such as what the connection is for. */
  note?: string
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
  const trust = clientTrust(client)
  if (trust === "unverified") return <Badge variant="yellow">{CONSENT_TEXT.unverifiedBadge}</Badge>
  if (trust === "identified") return <Badge variant="outline">{CONSENT_TEXT.identifiedBadge}</Badge>
  return <Badge variant="green">{CONSENT_TEXT.verifiedBadge}</Badge>
}

/** Organisation names by id, so a grant's `org:<id>` entries read as names; an id with no match stays as the id. */
type OrgNames = ReadonlyMap<string, string>

interface GrantRowProps {
  grant: OAuthGrantRow
  showRedirect: boolean
  orgNames: OrgNames
  revoke: RevokeControl
}

function accessWords(scope: GrantScope): string {
  const access = grantAccessScope(scope)
  if (access === DEPLOY_SCOPE) return "Read and change your data, schema and code"
  return describeScopes([access]).join(", ")
}

function GrantRow({ grant, showRedirect, orgNames, revoke }: GrantRowProps): React.ReactElement {
  const scope = parseGrantScope(grant.scope)
  const title = grantTitle({ client: grant.client, scopes: [], grantedAt: grant.grantedAt })
  const pending = revoke.pending?.includes(grant.id) === true
  return (
    <tr className={tableRowClass(false)}>
      <Td>
        <div className="space-x-2">
          <span className="font-medium text-foreground">{title}</span>
          <TrustBadge client={grant.client} />
        </div>
        {grant.note !== undefined && <p className="text-xs text-muted-foreground">{grant.note}</p>}
      </Td>
      {showRedirect && (
        <Td className="text-muted-foreground">{grant.redirectUri === undefined ? "" : redirectHost(grant.redirectUri)}</Td>
      )}
      <Td className="text-muted-foreground">{scope.orgIds.map((id) => orgNames.get(id) ?? id).join(", ")}</Td>
      <Td className="text-muted-foreground">
        {accessWords(scope)}
        {grantAccessScope(scope) === DEPLOY_SCOPE && <p className="text-xs">{DEPLOY_NOTE}</p>}
      </Td>
      <Td className="text-muted-foreground">{shortDate(grant.grantedAt)}</Td>
      <Td>
        <Button type="button" variant="destructive" aria-label={`Revoke ${title}`} disabled={pending} onClick={() => revoke.onRevoke(grant.id)}>
          {pending ? CONNECTED_APPS_TEXT.revoking : CONNECTED_APPS_TEXT.revoke}
        </Button>
      </Td>
    </tr>
  )
}

function head(showRedirect: boolean): React.ReactElement {
  return (
    <>
      <Th>{CONNECTED_APPS_TEXT.columnApp}</Th>
      {showRedirect && <Th>Redirects to</Th>}
      <Th>Organisations</Th>
      <Th>{CONNECTED_APPS_TEXT.columnAccess}</Th>
      <Th>{CONNECTED_APPS_TEXT.columnGranted}</Th>
      <Th><span className="sr-only">Actions</span></Th>
    </>
  )
}

/** The apps a person has approved on their account, each with a Revoke button. It fetches nothing. */
export function OAuthGrantList({ grants, organisations, revoke }: OAuthGrantListProps): React.ReactElement {
  const orgNames = useMemo(() => new Map(organisations.map((org) => [org.id, org.name])), [organisations])
  if (grants.length === 0) return <EmptyState title={CONNECTED_APPS_TEXT.appsEmpty} />
  const showRedirect = grants.some((grant) => grant.redirectUri !== undefined)
  return (
    <TableCard head={head(showRedirect)}>
      {grants.map((grant) => (
        <GrantRow key={grant.id} grant={grant} showRedirect={showRedirect} orgNames={orgNames} revoke={revoke} />
      ))}
    </TableCard>
  )
}
