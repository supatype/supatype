"use client"

import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react"
import type { OAuthApi, OAuthAuthorization } from "@supatype/client"
import {
  CONSENT_TEXT,
  clientIdentity,
  consentHeadline,
  createConsentController,
  describeScopes,
  redirectHost,
  type ConsentAnswer,
} from "@supatype/client/bindings"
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

/** Hold the consent request's state in React: look it up while signed in, and answer it on request. */
function useRequest(request: McpConsentRequest, navigate: (url: string) => void, active: boolean) {
  const { oauth, authorizationId } = request
  const controller = useMemo(() => createConsentController({ oauth, authorizationId, navigate }), [oauth, authorizationId, navigate])
  const [attempt, setAttempt] = useState(0)
  const phase = useSyncExternalStore(controller.subscribe, controller.phase)
  useEffect(() => {
    if (active) controller.load()
    return () => controller.dispose()
  }, [controller, active, attempt])
  return { phase, refuse: controller.refuse, answer: controller.answer, retry: () => setAttempt((n) => n + 1) }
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
      <h1 className={HEADING}>{CONSENT_TEXT.refusedTitle}</h1>
      <p className="text-sm text-red-700 dark:text-red-400" role="alert">
        {message}
      </p>
      <div className="flex gap-2">
        {onSignOut !== undefined && (
          <Button type="button" variant="secondary" className="flex-1" onClick={onSignOut}>
            {CONSENT_TEXT.signOut}
          </Button>
        )}
        <Button type="button" variant="primary" className="flex-1" onClick={onRetry}>
          {CONSENT_TEXT.tryAgain}
        </Button>
      </div>
    </>
  )
}

function Ask(props: { authorization: OAuthAuthorization; serverName: string; onAnswer(action: ConsentAnswer): void }): React.ReactElement {
  const { authorization, serverName, onAnswer } = props
  const { client, redirectUri } = authorization
  const headline = consentHeadline(authorization, serverName)
  const identity = clientIdentity(client)
  return (
    <>
      <h1 className={HEADING}>{headline.client + headline.rest}</h1>
      {identity.host !== null && (
        <p className={MUTED}>
          {CONSENT_TEXT.identifiedIntro}<strong className="text-base text-neutral-900 dark:text-neutral-100">{identity.host}</strong>
          {CONSENT_TEXT.identifiedNote}
        </p>
      )}
      {identity.unverified && (
        <p className={MUTED}>
          <Badge variant="warning">{CONSENT_TEXT.unverifiedBadge}</Badge>
          {CONSENT_TEXT.unverifiedNote}
        </p>
      )}
      {client.uri !== "" && <p className={MUTED}>{client.uri}</p>}
      <div className="space-y-2">
        <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">{CONSENT_TEXT.scopesIntro}</p>
        <ul className="list-disc space-y-1 pl-5 text-sm text-neutral-900 dark:text-neutral-100" aria-label={CONSENT_TEXT.scopesLabel}>
          {describeScopes(authorization.scopes).map((words) => (
            <li key={words}>{words}</li>
          ))}
        </ul>
      </div>
      <p className={MUTED}>
        {CONSENT_TEXT.redirectIntro}<strong className="text-base text-neutral-900 dark:text-neutral-100">{redirectHost(redirectUri)}</strong>
        <br />
        <code className="text-xs">{redirectUri}</code>
      </p>
      <p className="text-sm text-red-700 dark:text-red-400" role="alert">
        {CONSENT_TEXT.warning}
      </p>
      <div className="flex gap-2">
        <Button type="button" variant="secondary" className="flex-1" onClick={() => onAnswer("deny")}>
          {CONSENT_TEXT.deny}
        </Button>
        <Button type="button" variant="primary" className="flex-1" onClick={() => onAnswer("approve")}>
          {CONSENT_TEXT.approve}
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
  const { phase, refuse, answer, retry } = useRequest(request, navigate, auth.state === "signed-in")
  const { onSignOut } = auth
  const signOut = useCallback(() => {
    onSignOut?.().catch(() => refuse(CONSENT_TEXT.signOutFailed))
  }, [onSignOut, refuse])

  if (auth.state === "signed-out") return <>{auth.signIn}</>
  if (auth.state === "loading") return <Frame fullScreen={fullScreen}><Notice text={CONSENT_TEXT.checkingSignIn} /></Frame>
  return (
    <Frame fullScreen={fullScreen}>
      {phase.kind === "ask" && <Ask authorization={phase.authorization} serverName={request.serverName} onAnswer={answer} />}
      {phase.kind === "refused" && (
        <Refused message={phase.message} onRetry={retry} {...(onSignOut !== undefined && { onSignOut: signOut })} />
      )}
      {(phase.kind === "loading" || phase.kind === "leaving") && (
        <Notice text={phase.kind === "leaving" ? CONSENT_TEXT.leaving : CONSENT_TEXT.checkingRequest} />
      )}
    </Frame>
  )
}

export { describeScopes, redirectHost }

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
