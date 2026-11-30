import type { AnyClient } from "@supatype/client"
import { McpConsent, SupatypeProvider, useMcpConsentAuth, useSupatype } from "@supatype/react"
import { LoginForm, MagicLinkForm, OAuthButton, type AuthFormClassNames } from "@supatype/react-auth"
import { Card } from "@supatype/ui"
import React, { useEffect, useState } from "react"
import { loadSignInMethods, type SignInMethods } from "./signInMethods.js"

/** The id the page's address carries, or null when it carries none. */
export function authorizationIdFrom(search: string): string | null {
  const id = new URLSearchParams(search).get("authorization_id")
  return id === null || id.trim() === "" ? null : id.trim()
}

/** The muted line of text the page puts under a heading or between two controls. */
const MUTED = "text-sm text-neutral-600 dark:text-neutral-400"

/**
 * How the app's sign-in forms look here. They ship no stylesheet and the page's policy refuses a
 * style attribute, so every control is styled by a class.
 */
const FORM_CLASSES: AuthFormClassNames = {
  title: "text-base font-semibold",
  field: "space-y-1",
  label: "block text-sm font-medium",
  input: "block h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm dark:border-neutral-700 dark:bg-neutral-900",
  submit: "h-10 w-full rounded-lg bg-purple-600 px-4 text-sm font-medium text-white hover:bg-purple-700 disabled:opacity-50",
  error: "text-sm text-red-700 dark:text-red-400",
  message: MUTED,
}

const PROVIDER_BUTTON =
  "inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:bg-neutral-900 dark:hover:bg-neutral-800"

function PageCard({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-6 py-12">
      <Card className="mx-auto w-full max-w-md space-y-4">{children}</Card>
    </div>
  )
}

/** The project's sign-in methods, once its settings have been read. Null until then. */
function useSignInMethods(origin: string): SignInMethods | null {
  const [methods, setMethods] = useState<SignInMethods | null>(null)
  useEffect(() => {
    let current = true
    void loadSignInMethods(origin).then((found) => {
      if (current) setMethods(found)
    })
    return () => {
      current = false
    }
  }, [origin])
  return methods
}

interface SignInProps {
  origin: string
  /** Where a provider or an emailed link sends the browser back to: this page, on the same request. */
  returnTo: string
}

/** Every way the project lets a visitor sign in, each returning to this page. */
function SignIn({ origin, returnTo }: SignInProps): React.ReactElement {
  const methods = useSignInMethods(origin)
  const [failure, setFailure] = useState<string | null>(null)
  if (methods === null) {
    return (
      <PageCard>
        <p className={MUTED}>Loading sign-in options</p>
      </PageCard>
    )
  }
  const none = !methods.password && !methods.magicLink && methods.providers.length === 0
  return (
    <PageCard>
      <p className={MUTED}>Sign in to approve this connection.</p>
      {none && <p className={MUTED}>No sign-in method is turned on for this project.</p>}
      {methods.providers.map((provider) => (
        <OAuthButton key={provider} provider={provider} redirectTo={returnTo} className={PROVIDER_BUTTON} onError={(error) => setFailure(error.message)} />
      ))}
      {failure !== null && <p className={FORM_CLASSES.error}>{failure}</p>}
      {methods.password && <LoginForm className="space-y-3" classNames={FORM_CLASSES} />}
      {methods.magicLink && <MagicLinkForm className="space-y-3" classNames={FORM_CLASSES} redirectTo={returnTo} />}
    </PageCard>
  )
}

function Missing(): React.ReactElement {
  return (
    <PageCard>
      <h1 className="text-lg font-semibold">No request to approve</h1>
      <p className={MUTED}>This page is opened by an application asking to connect. Start the connection from that application.</p>
    </PageCard>
  )
}

/** The page's address, as far as the sign-in and the request need it. */
export interface PageAddress {
  /** `location.origin`: the auth server's own, so `/auth/v1` is under it. */
  origin: string
  /** `location.pathname`. */
  pathname: string
  /** `location.search`, which carries the `authorization_id`. */
  search: string
}

function Consent({ authorizationId, page, appName }: { authorizationId: string; page: PageAddress; appName: string }): React.ReactElement {
  const client = useSupatype()
  const returnTo = `${page.origin}${page.pathname}?authorization_id=${encodeURIComponent(authorizationId)}`
  const auth = useMcpConsentAuth(<SignIn origin={page.origin} returnTo={returnTo} />)
  return <McpConsent request={{ oauth: client.auth.oauth, authorizationId, serverName: appName }} auth={auth} />
}

export interface ConsentAppProps {
  client: AnyClient
  page: PageAddress
  /** What the person approving knows the app as: `mcp.app.name`, else the host. */
  appName: string
}

/**
 * The default approval page: `McpConsent`, signed in with every method the project has on, reading
 * the request from the address and talking to the same origin's auth server.
 */
export function ConsentApp({ client, page, appName }: ConsentAppProps): React.ReactElement {
  const authorizationId = authorizationIdFrom(page.search)
  return (
    <SupatypeProvider client={client}>
      {authorizationId === null ? <Missing /> : <Consent authorizationId={authorizationId} page={page} appName={appName} />}
    </SupatypeProvider>
  )
}
