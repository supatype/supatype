import type { AnyClient } from "@supatype/client"
import { McpConsent, SupatypeProvider, useMcpConsentAuth, useSupatype } from "@supatype/react"
import { LoginForm } from "@supatype/react-auth"
import { Card } from "@supatype/ui"
import React from "react"

/** The id the page's address carries, or null when it carries none. */
export function authorizationIdFrom(search: string): string | null {
  const id = new URLSearchParams(search).get("authorization_id")
  return id === null || id.trim() === "" ? null : id.trim()
}

/** The app's sign-in, in the frame the page puts around anything it shows. */
const SIGN_IN = (
  <PageCard>
    <p className="text-sm text-neutral-600 dark:text-neutral-400">Sign in to approve this connection.</p>
    <LoginForm
      className="space-y-3"
      classNames={{
        title: "text-lg font-semibold",
        field: "space-y-1",
        label: "block text-sm font-medium",
        input: "block h-10 w-full rounded-lg border border-neutral-300 bg-white px-3 text-sm dark:border-neutral-700 dark:bg-neutral-900",
        submit: "h-10 w-full rounded-lg bg-purple-600 px-4 text-sm font-medium text-white hover:bg-purple-700 disabled:opacity-50",
        error: "text-sm text-red-700 dark:text-red-400",
      }}
    />
  </PageCard>
)

function PageCard({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-6 py-12">
      <Card className="mx-auto w-full max-w-md space-y-4">{children}</Card>
    </div>
  )
}

function Missing(): React.ReactElement {
  return (
    <PageCard>
      <h1 className="text-lg font-semibold">No request to approve</h1>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        This page is opened by an application asking to connect. Start the connection from that application.
      </p>
    </PageCard>
  )
}

function Consent({ authorizationId, host }: { authorizationId: string; host: string }): React.ReactElement {
  const client = useSupatype()
  const auth = useMcpConsentAuth(SIGN_IN)
  return <McpConsent request={{ oauth: client.auth.oauth, authorizationId, serverName: host }} auth={auth} />
}

export interface ConsentAppProps {
  client: AnyClient
  /** The page's query string, `location.search`. */
  search: string
  /** The host the page is served from: what the app is called to the person approving, for now. */
  host: string
}

/**
 * The default approval page: `McpConsent`, signed in with the app's own password form, reading the
 * request from the address and talking to the same origin's auth server.
 */
export function ConsentApp({ client, search, host }: ConsentAppProps): React.ReactElement {
  const authorizationId = authorizationIdFrom(search)
  return (
    <SupatypeProvider client={client}>
      {authorizationId === null ? <Missing /> : <Consent authorizationId={authorizationId} host={host} />}
    </SupatypeProvider>
  )
}
