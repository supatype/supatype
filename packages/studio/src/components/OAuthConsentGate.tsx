"use client"

import type { SupatypeClient } from "@supatype/client"
import React, { useCallback, useEffect, useMemo } from "react"
import { StudioAuthClientContext } from "../hooks/useAdminClient.js"
import { useStudioAuth } from "../hooks/useStudioAuth.js"
import { browserNavigation } from "../lib/browser-navigation.js"
import { consentLocation, forgetPending, pendingAuthorization, rememberPending, type ConsentEndpoint } from "../lib/oauth-consent.js"
import { signInWithPassword } from "../lib/password-sign-in.js"
import { OAuthConsent } from "../views/OAuthConsent.js"
import { redirectHost } from "./OAuthConsentCard.js"
import { CheckingAccess, StudioSignInPage } from "./StudioAccessGate.js"

export interface OAuthConsentGateProps {
  /** Where the project's auth server is. */
  endpoint: ConsentEndpoint
  authClient: SupatypeClient
  authorizationId: string
}

const SIGN_IN_INTRO = {
  title: "Sign in to approve this connection",
  description: "An application is asking to connect to this project. Sign in with the account you want it to act as.",
}

function SignedOut({ endpoint, authClient, authorizationId }: OAuthConsentGateProps): React.ReactElement {
  // A provider sign-in leaves this page and returns to Studio's front door; this is what brings the
  // person back to the request.
  useEffect(() => rememberPending(authorizationId), [authorizationId])
  const signIn = useCallback(
    (email: string, password: string, captchaToken?: string) => signInWithPassword(authClient, email, password, captchaToken),
    [authClient],
  )
  return <StudioSignInPage connection={{ ...endpoint, authClient }} signIn={signIn} intro={SIGN_IN_INTRO} />
}

function Inner(props: OAuthConsentGateProps): React.ReactElement {
  const { session, loading, signOut } = useStudioAuth()
  const { endpoint, authorizationId } = props
  const { apiBaseUrl, anonKey } = endpoint
  const token = session?.accessToken ?? null
  const connection = useMemo(() => (token === null ? null : { apiBaseUrl, anonKey, accessToken: token }), [apiBaseUrl, anonKey, token])
  // Signed in here, so nothing is left waiting on a sign-in that leaves the page.
  useEffect(() => {
    if (token !== null) forgetPending()
  }, [token])
  if (loading) return <CheckingAccess message="Checking sign-in..." />
  if (connection === null) return <SignedOut {...props} />
  return (
    <OAuthConsent
      request={{ connection, authorizationId, projectName: redirectHost(apiBaseUrl) }}
      onSignOut={async () => {
        const { error } = await signOut()
        if (error !== null) throw error
      }}
    />
  )
}

/**
 * The consent page's sign-in: whoever is signed in to the project may approve a client for
 * themselves, so unlike Studio's own gate this asks for no Studio role. The MCP service checks
 * roles when the client uses what it was given.
 */
export function OAuthConsentGate(props: OAuthConsentGateProps): React.ReactElement {
  return (
    <StudioAuthClientContext.Provider value={props.authClient}>
      <Inner {...props} />
    </StudioAuthClientContext.Provider>
  )
}

function ReturnToRequest({ basename }: { basename: string | undefined }): null {
  const { session, loading } = useStudioAuth()
  const signedIn = !loading && session !== null
  useEffect(() => {
    if (!signedIn) return
    const pending = pendingAuthorization()
    if (pending === null) return
    forgetPending()
    browserNavigation.assign(consentLocation(pending, basename))
  }, [signedIn, basename])
  return null
}

/**
 * Sends a person who left for a provider sign-in on behalf of a connection request back to that
 * request once the sign-in has finished, instead of leaving them on Studio's front door.
 */
export function PendingConsentRedirect({ authClient, basename }: { authClient: SupatypeClient; basename: string | undefined }): React.ReactElement {
  return (
    <StudioAuthClientContext.Provider value={authClient}>
      <ReturnToRequest basename={basename} />
    </StudioAuthClientContext.Provider>
  )
}
