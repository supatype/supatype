"use client"

import React, { useCallback, useEffect, useState } from "react"
import { Button, Card } from "../components/ui.js"
import { OAuthConsentCard, type ConsentSummaryData } from "../components/OAuthConsentCard.js"
import { browserNavigation } from "../lib/browser-navigation.js"
import {
  ConsentError,
  answerAuthorization,
  forgetPending,
  lookupAuthorization,
  type ConsentAction,
  type ConsentConnection,
  type ConsentRequest,
  type ConsentTarget,
} from "../lib/oauth-consent.js"

export interface OAuthConsentProps {
  request: ConsentTarget
  /** Offered when the refusal is about who is signed in; a rejection is shown as a refusal. */
  onSignOut(): Promise<void>
}

type Phase =
  | { kind: "loading" }
  | { kind: "ask"; request: ConsentRequest }
  | { kind: "leaving" }
  | { kind: "refused"; error: ConsentError }

const FAILED = new ConsentError("Something went wrong. Try again.")
const SIGN_OUT_FAILED = new ConsentError("Could not sign you out. Try again.")

function asConsentError(err: unknown): ConsentError {
  return err instanceof ConsentError ? err : FAILED
}

/** Leave Studio for the client's own address, once the pending sign-in marker has no more use. */
function leaveTo(url: string): void {
  forgetPending()
  browserNavigation.assign(url)
}

/** Look the authorization up; an approved one goes straight on, anything else is asked about. */
function useLookup(connection: ConsentConnection, authorizationId: string): [Phase, React.Dispatch<React.SetStateAction<Phase>>, () => void] {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let cancelled = false
    setPhase({ kind: "loading" })
    lookupAuthorization(connection, authorizationId).then(
      (found) => {
        if (cancelled) return
        if (found.kind === "redirect") {
          setPhase({ kind: "leaving" })
          leaveTo(found.url)
        } else {
          setPhase({ kind: "ask", request: found.request })
        }
      },
      (err: unknown) => {
        if (!cancelled) setPhase({ kind: "refused", error: asConsentError(err) })
      },
    )
    return () => {
      cancelled = true
    }
  }, [connection.apiBaseUrl, connection.anonKey, connection.accessToken, authorizationId, attempt])
  return [phase, setPhase, () => setAttempt((n) => n + 1)]
}

function Page({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-6 py-12">
      <Card className="w-full max-w-md space-y-4 p-6">{children}</Card>
    </div>
  )
}

interface AskProps {
  request: ConsentRequest
  projectName: string
  onAnswer(action: ConsentAction): void
}

function Ask({ request, projectName, onAnswer }: AskProps): React.ReactElement {
  const clientName = request.client.name === "" ? "An application" : request.client.name
  const summary: ConsentSummaryData = {
    heading: `${clientName} wants to access ${projectName} as ${request.user.email}`,
    clientUri: request.client.uri,
    scope: request.scope,
    redirectUri: request.redirectUri,
    redirectDisplay: "address",
  }
  return (
    <Page>
      <OAuthConsentCard summary={summary} onAnswer={onAnswer} />
    </Page>
  )
}

function Refused({ error, onRetry, onSignOut }: { error: ConsentError; onRetry(): void; onSignOut(): void }): React.ReactElement {
  return (
    <Page>
      <h1 className="text-lg font-semibold text-foreground">This request cannot be completed</h1>
      <p className="text-sm text-destructive-text" role="alert">
        {error.message}
      </p>
      <div className="flex gap-2">
        <Button type="button" size="md" className="flex-1 justify-center" onClick={onSignOut}>
          Sign out
        </Button>
        <Button type="button" variant="primary" size="md" className="flex-1 justify-center" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </Page>
  )
}

/** The page when its address names no request: nothing to look up, so it says so. */
export function OAuthConsentMissing(): React.ReactElement {
  return (
    <Page>
      <h1 className="text-lg font-semibold text-foreground">No request to approve</h1>
      <p className="text-sm text-muted-foreground">This page is opened by an application asking to connect. Start the connection from that application.</p>
    </Page>
  )
}

/** The page an MCP client's sign-in lands on: who is asking, what for, and Approve or Deny. */
export function OAuthConsent({ request, onSignOut }: OAuthConsentProps): React.ReactElement {
  const { connection, authorizationId, projectName } = request
  const [phase, setPhase, retry] = useLookup(connection, authorizationId)
  const signOut = useCallback(() => {
    onSignOut().catch(() => setPhase({ kind: "refused", error: SIGN_OUT_FAILED }))
  }, [onSignOut, setPhase])
  const answer = useCallback(
    (action: ConsentAction) => {
      setPhase({ kind: "leaving" })
      answerAuthorization(connection, authorizationId, action).then(leaveTo, (err: unknown) =>
        setPhase({ kind: "refused", error: asConsentError(err) }),
      )
    },
    [connection, authorizationId, setPhase],
  )
  if (phase.kind === "ask") return <Ask request={phase.request} projectName={projectName} onAnswer={answer} />
  if (phase.kind === "refused") return <Refused error={phase.error} onRetry={retry} onSignOut={signOut} />
  return (
    <Page>
      <p className="text-center text-sm text-muted-foreground">{phase.kind === "leaving" ? "Sending you back to the app..." : "Checking this request..."}</p>
    </Page>
  )
}
