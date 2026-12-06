import React from "react"
import type { OAuthClientInfo } from "@supatype/client"
import { CONSENT_TEXT, clientIdentity } from "@supatype/client/bindings"
import { Badge, Button } from "./ui.js"
import { scopesOf, type ConsentAction } from "../lib/oauth-consent.js"

/** How the address the browser goes to after the answer is written out. */
export type RedirectDisplay = "address" | "host"

export interface ConsentSummaryData {
  /** The heading, already naming the client and the project: hosts word it differently. */
  heading: string
  clientUri: string
  scope: string
  redirectUri: string
  /** `address` shows the whole redirect address; `host` shows only its host, in bold. */
  redirectDisplay: RedirectDisplay
  /** The resource the scopes apply to, when the host shows one. */
  resource?: string
}

/** The host a redirect address names, so a person can tell where their browser goes. */
export function redirectHost(redirectUri: string): string {
  try {
    return new URL(redirectUri).host
  } catch {
    return redirectUri
  }
}

function Scopes({ scope }: { scope: string }): React.ReactElement {
  const scopes = scopesOf(scope)
  if (scopes.length === 0) return <p className="text-sm text-muted-foreground">No specific scopes were requested.</p>
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Requested access">
      {scopes.map((s) => (
        <li key={s}>
          <Badge variant="outline">{s}</Badge>
        </li>
      ))}
    </ul>
  )
}

function Redirect({ uri, display }: { uri: string; display: RedirectDisplay }): React.ReactElement {
  return (
    <p className="text-sm text-muted-foreground">
      After you answer, your browser goes to{" "}
      {display === "host" ? (
        <span className="font-medium text-foreground">{redirectHost(uri)}</span>
      ) : (
        <code className="rounded bg-muted px-1 py-0.5 text-xs">{uri}</code>
      )}
    </p>
  )
}

/** Who is asking, for what, and where the browser goes after. Shared by every consent screen. */
export function ConsentSummary({ summary }: { summary: ConsentSummaryData }): React.ReactElement {
  return (
    <>
      <h1 className="text-lg font-semibold text-foreground">{summary.heading}</h1>
      {summary.clientUri !== "" && <p className="text-sm text-muted-foreground">{summary.clientUri}</p>}
      <div className="space-y-2">
        <p className="text-sm font-medium text-foreground">It is asking for</p>
        <Scopes scope={summary.scope} />
        {summary.resource !== undefined && <p className="text-xs text-muted-foreground">On {summary.resource}</p>}
      </div>
      <Redirect uri={summary.redirectUri} display={summary.redirectDisplay} />
    </>
  )
}

/** Who the client is, as far as the auth server knows: verified, named by its address, or self-registered. */
export function ClientTrust({ client, redirectUri }: { client: OAuthClientInfo; redirectUri: string }): React.ReactElement {
  const { host, unverified } = clientIdentity(client)
  return (
    <div className="space-y-2">
      {unverified && (
        <p className="text-sm text-muted-foreground">
          <Badge variant="yellow">{CONSENT_TEXT.unverifiedBadge}</Badge>
          {CONSENT_TEXT.unverifiedNote}
        </p>
      )}
      {host !== null && (
        <p className="text-sm text-muted-foreground">
          {CONSENT_TEXT.identifiedIntro}
          <strong className="text-foreground">{host}</strong>
          {CONSENT_TEXT.identifiedNote}
        </p>
      )}
      {!unverified && host === null && <Badge variant="green">Verified</Badge>}
      <p className="text-sm text-muted-foreground">
        It sends your browser to <strong className="text-foreground">{redirectHost(redirectUri)}</strong>
      </p>
    </div>
  )
}

/** What an account-level host adds to the card; a project-level host passes none of it. */
export interface ConsentCardOptions {
  /** The client, so the card can say whether it is verified. Omitted, the card says nothing about trust. */
  client?: OAuthClientInfo
  /** Choices between the summary and the actions, such as the organisation picker. */
  choices?: React.ReactNode
  /** True while the choices are not valid; Deny stays available. */
  approveDisabled?: boolean
}

export interface OAuthConsentCardProps {
  summary: ConsentSummaryData
  /** Whose login the connection acts as, shown between the summary and the warning when the host has one. */
  identity?: React.ReactNode
  options?: ConsentCardOptions
  onAnswer(action: ConsentAction): void
}

/**
 * The approval screen's content: the summary, the warning, and Approve or Deny. The host supplies
 * the surrounding card and what differs between hosts through `summary`, `identity` and `options`.
 */
export function OAuthConsentCard({ summary, identity, options = {}, onAnswer }: OAuthConsentCardProps): React.ReactElement {
  const { client, choices, approveDisabled = false } = options
  return (
    <>
      <ConsentSummary summary={summary} />
      {client !== undefined && <ClientTrust client={client} redirectUri={summary.redirectUri} />}
      {identity}
      {choices}
      <p className="text-sm text-destructive-text" role="alert">
        Approve only a connection you started yourself, from a tool you just opened. If you did not start this, deny it.
      </p>
      <div className="flex gap-2">
        <Button type="button" size="md" className="flex-1 justify-center" onClick={() => onAnswer("deny")}>
          Deny
        </Button>
        <Button type="button" variant="primary" size="md" className="flex-1 justify-center" disabled={approveDisabled} onClick={() => onAnswer("approve")}>
          Approve
        </Button>
      </div>
    </>
  )
}
