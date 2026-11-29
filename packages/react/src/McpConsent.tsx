"use client"

import React, { useCallback, useEffect, useState } from "react"
import { UNREADABLE_RESPONSE, type OAuthApi, type OAuthAuthorization, type SupatypeError } from "@supatype/client"
import { Badge, Button, Card } from "@supatype/ui"
import { useAuth } from "./useAuth.js"

/**
 * The one screen where a person approves or denies an app asking to connect: an MCP client such as
 * Claude or Cursor, asking for access to an app's data. Studio's consent view, the page Supatype
 * serves by default and an app's own consent route all render this, so a fix reaches every one.
 */

/** Which request the screen answers, and how to reach the auth server about it. */
export interface McpConsentRequest {
  /** `client.auth.oauth`. */
  oauth: OAuthApi
  /** The `authorization_id` the auth server put in the page's address. */
  authorizationId: string
  /** What the app calls this server, such as `mcp.app.name`: "Claude wants to access <serverName>". */
  serverName: string
}

/** Whether anyone is signed in, and what to show when no one is. */
export interface McpConsentAuth {
  state: "loading" | "signed-out" | "signed-in"
  /** Shown while signed out: the app's own sign-in (`LoginForm` from `@supatype/react-auth`, or its gate). */
  signIn: React.ReactNode
  /** Offered when a refusal may be about who is signed in. Omitted, there is no Sign out button. */
  onSignOut?: (() => Promise<void>) | undefined
}

export interface McpConsentOptions {
  /** Where the browser goes once the request is answered. Default: `window.location.assign`. */
  navigate?: ((url: string) => void) | undefined
  /** Centre the screen on its own page (default), or leave the page around it to the host. */
  fullScreen?: boolean | undefined
}

export interface McpConsentProps {
  request: McpConsentRequest
  auth: McpConsentAuth
  options?: McpConsentOptions | undefined
}

/** The scopes the MCP server defines; anything else is shown as the auth server wrote it. */
const READ_SCOPE = "mcp:read"
const WRITE_SCOPE = "mcp:write"

/** What the requested scopes let the app do, in words. Reading is implied by changing. */
export function describeScopes(scopes: readonly string[]): string[] {
  const words: string[] = []
  if (scopes.includes(WRITE_SCOPE)) words.push("Read and change your data")
  else if (scopes.includes(READ_SCOPE)) words.push("Read your data")
  for (const scope of scopes) if (scope !== READ_SCOPE && scope !== WRITE_SCOPE) words.push(scope)
  return words
}

/** The host a redirect address names, so a person can tell where their browser goes. */
export function redirectHost(redirectUri: string): string {
  try {
    return new URL(redirectUri).host
  } catch {
    return redirectUri
  }
}

/** Why a call failed, in words for the person at the screen. */
const FAILED = "Something went wrong. Try again."

function refusalFor(error: SupatypeError): string {
  const { status } = error
  if (status === 404) {
    return "This request has expired, never existed, or was started by a different account. Start the connection again from your MCP client, signed in as the account that started it."
  }
  if (status === 400) {
    return "This request has already been answered. Start the connection again from your MCP client if you still need it."
  }
  if (status === 401 || status === 403) return "Your sign-in is not valid for this request. Sign in again to continue."
  if (error.code === UNREADABLE_RESPONSE) return "The auth server sent an answer this page could not read. Try again."
  if (status === undefined) return "Could not reach the auth server. Check your connection and try again."
  return `The auth server could not handle this request (HTTP ${status}). Try again.`
}

type Phase =
  | { kind: "loading" }
  | { kind: "ask"; authorization: OAuthAuthorization }
  | { kind: "leaving" }
  | { kind: "refused"; message: string }

type Answer = "approve" | "deny"

/** Look the request up while signed in; an approved one goes straight on, anything else is asked about. */
function useRequest(request: McpConsentRequest, navigate: (url: string) => void, active: boolean) {
  const { oauth, authorizationId } = request
  const [phase, setPhase] = useState<Phase>({ kind: "loading" })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!active) return
    let cancelled = false
    setPhase({ kind: "loading" })
    oauth.getAuthorization(authorizationId).then(
      ({ data, error }) => {
        if (cancelled) return
        if (error !== null) return setPhase({ kind: "refused", message: refusalFor(error) })
        if (data.kind === "redirect") {
          setPhase({ kind: "leaving" })
          return navigate(data.url)
        }
        setPhase({ kind: "ask", authorization: data.authorization })
      },
      () => {
        if (!cancelled) setPhase({ kind: "refused", message: FAILED })
      },
    )
    return () => {
      cancelled = true
    }
  }, [oauth, authorizationId, navigate, active, attempt])
  const answer = useCallback(
    (action: Answer) => {
      setPhase({ kind: "leaving" })
      const sent = action === "approve" ? oauth.approve(authorizationId) : oauth.deny(authorizationId)
      sent.then(
        ({ data, error }) => (error !== null ? setPhase({ kind: "refused", message: refusalFor(error) }) : navigate(data.redirectUrl)),
        () => setPhase({ kind: "refused", message: FAILED }),
      )
    },
    [oauth, authorizationId, navigate],
  )
  return { phase, setPhase, answer, retry: () => setAttempt((n) => n + 1) }
}

function Frame({ fullScreen, children }: { fullScreen: boolean; children: React.ReactNode }): React.ReactElement {
  const card = <Card className="mx-auto w-full max-w-md space-y-4">{children}</Card>
  if (!fullScreen) return card
  return <div className="flex min-h-screen flex-col items-center justify-center px-6 py-12">{card}</div>
}

const MUTED = "text-sm text-neutral-600 dark:text-neutral-400"
const HEADING = "text-lg font-semibold text-neutral-900 dark:text-neutral-100"

function Notice({ text }: { text: string }): React.ReactElement {
  return <p className={`${MUTED} text-center`}>{text}</p>
}

function Refused(props: { message: string; onRetry(): void; onSignOut?: (() => void) | undefined }): React.ReactElement {
  const { message, onRetry, onSignOut } = props
  return (
    <>
      <h1 className={HEADING}>This request cannot be completed</h1>
      <p className="text-sm text-red-700 dark:text-red-400" role="alert">
        {message}
      </p>
      <div className="flex gap-2">
        {onSignOut !== undefined && (
          <Button type="button" variant="secondary" className="flex-1" onClick={onSignOut}>
            Sign out
          </Button>
        )}
        <Button type="button" variant="primary" className="flex-1" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </>
  )
}

function Ask(props: { authorization: OAuthAuthorization; serverName: string; onAnswer(action: Answer): void }): React.ReactElement {
  const { authorization, serverName, onAnswer } = props
  const { client, user, redirectUri } = authorization
  const clientName = client.name === "" ? "An application" : client.name
  return (
    <>
      <h1 className={HEADING}>{`${clientName} wants to access ${serverName} as ${user.email}`}</h1>
      {!client.verified && (
        <p className={MUTED}>
          <Badge variant="warning">Unverified</Badge> This app registered itself. Only approve it if you recognise it.
        </p>
      )}
      {client.uri !== "" && <p className={MUTED}>{client.uri}</p>}
      <div className="space-y-2">
        <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">It will be able to</p>
        <ul className="list-disc space-y-1 pl-5 text-sm text-neutral-900 dark:text-neutral-100" aria-label="Requested access">
          {describeScopes(authorization.scopes).map((words) => (
            <li key={words}>{words}</li>
          ))}
        </ul>
      </div>
      <p className={MUTED}>
        After you answer, your browser goes to <strong className="text-base text-neutral-900 dark:text-neutral-100">{redirectHost(redirectUri)}</strong>
        <br />
        <code className="text-xs">{redirectUri}</code>
      </p>
      <p className="text-sm text-red-700 dark:text-red-400" role="alert">
        Approve only a connection you started yourself, from a tool you just opened. If you did not start this, deny it.
      </p>
      <div className="flex gap-2">
        <Button type="button" variant="secondary" className="flex-1" onClick={() => onAnswer("deny")}>
          Deny
        </Button>
        <Button type="button" variant="primary" className="flex-1" onClick={() => onAnswer("approve")}>
          Approve
        </Button>
      </div>
    </>
  )
}

/**
 * Who is asking to connect, what they would be able to do, where the browser goes next, and Approve
 * or Deny. Signs the person in first, through `auth.signIn`, when no one is.
 */
export function McpConsent({ request, auth, options }: McpConsentProps): React.ReactElement {
  const fullScreen = options?.fullScreen ?? true
  const navigate = options?.navigate ?? defaultNavigate
  const { phase, setPhase, answer, retry } = useRequest(request, navigate, auth.state === "signed-in")
  const { onSignOut } = auth
  const signOut = useCallback(() => {
    onSignOut?.().catch(() => setPhase({ kind: "refused", message: "Could not sign you out. Try again." }))
  }, [onSignOut, setPhase])

  if (auth.state === "signed-out") return <>{auth.signIn}</>
  if (auth.state === "loading") return <Frame fullScreen={fullScreen}><Notice text="Checking sign-in..." /></Frame>
  return (
    <Frame fullScreen={fullScreen}>
      {phase.kind === "ask" && <Ask authorization={phase.authorization} serverName={request.serverName} onAnswer={answer} />}
      {phase.kind === "refused" && (
        <Refused message={phase.message} onRetry={retry} {...(onSignOut !== undefined && { onSignOut: signOut })} />
      )}
      {(phase.kind === "loading" || phase.kind === "leaving") && (
        <Notice text={phase.kind === "leaving" ? "Sending you back to the app..." : "Checking this request..."} />
      )}
    </Frame>
  )
}

function defaultNavigate(url: string): void {
  window.location.assign(url)
}

/**
 * `McpConsent`'s `auth` from the signed-in state `useAuth` holds, for an app or page that renders
 * inside a `<SupatypeProvider>`. `signIn` is what to show while signed out.
 */
export function useMcpConsentAuth(signIn: React.ReactNode): McpConsentAuth {
  const { session, loading, signOut } = useAuth()
  const state = loading ? "loading" : session === null ? "signed-out" : "signed-in"
  const out = useCallback(async () => {
    const { error } = await signOut()
    if (error !== null) throw error
  }, [signOut])
  return { state, signIn, onSignOut: out }
}
