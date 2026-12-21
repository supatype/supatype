"use client"

import { useState, useEffect, useMemo } from "react"
import type {
  AuthClient,
  Session,
  SignInWithPasskeyOptions,
  SignInWithSSOCredentials,
  SignInWithSSOResult,
  User,
  AuthChangeEvent,
  AuthRedirectError,
  SupatypeError,
} from "@supatype/client"
import { useSupatype } from "./context.js"
import { reportThrown } from "@supatype/client/bindings"

export interface UseAuthReturn {
  /** The currently authenticated user, or null if not signed in. */
  user: User | null
  /** The current session (includes access token), or null. */
  session: Session | null
  /**
   * True while loading the initial auth state, which includes finishing a sign-in the page's URL
   * carries (an OAuth or email-link redirect).
   */
  loading: boolean
  /** The sign-in the auth server refused and reported in the page's URL, or null. */
  error: AuthRedirectError | null
  /** Sign up with email and password. */
  signUp(credentials: {
    email: string
    password: string
    options?: { data?: Record<string, unknown> } | undefined
  }): Promise<{ data: { session: Session | null; user: User | null }; error: SupatypeError | null }>
  /** Sign in with email and password. */
  signIn(credentials: {
    email: string
    password: string
  }): Promise<{ data: { session: Session | null; user: User | null }; error: SupatypeError | null }>
  /** Sign in with a passkey (WebAuthn), discoverable by default or limited to an email. */
  signInWithPasskey(options?: SignInWithPasskeyOptions | undefined): Promise<{
    data: { session: Session | null; user: User | null }
    error: SupatypeError | null
  }>
  /** Sign in via OAuth provider (returns redirect URL). */
  signInWithOAuth(opts: {
    provider: string
    options?: { redirectTo?: string } | undefined
  }): Promise<{ data: { url: string; provider: string }; error: SupatypeError | null }>
  /**
   * Sign in with SAML single sign-on, by email domain or provider ID: sends the browser to the
   * identity provider unless `skipBrowserRedirect`, and returns its URL.
   */
  signInWithSSO(params: SignInWithSSOCredentials): Promise<SignInWithSSOResult>
  /** Sign in with a magic link (OTP) sent to the email. */
  signInWithOtp(opts: {
    email: string
    options?: { emailRedirectTo?: string } | undefined
  }): Promise<{ data: { messageId?: string | undefined }; error: SupatypeError | null }>
  /** Sign out the current user. */
  signOut(): Promise<{ error: SupatypeError | null }>
}

/**
 * Access auth state and methods. Must be used inside a <SupatypeProvider>.
 *
 * @example
 * ```tsx
 * function LoginButton() {
 *   const { user, signIn, signOut } = useAuth()
 *   if (user) return <button onClick={signOut}>Sign out</button>
 *   return <button onClick={() => signIn({ email, password })}>Sign in</button>
 * }
 * ```
 */
export function useAuth(): UseAuthReturn {
  const client = useSupatype()
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<AuthRedirectError | null>(null)

  useEffect(() => {
    let active = true
    // Seed once the client has started: the stored session, or the one the page's URL carried.
    void client.auth.initialize().then(async ({ error: redirectError }) => {
      const { data } = await client.auth.getSession()
      if (!active) return
      setSession(data.session)
      setError(redirectError)
      setLoading(false)
    }).catch((e: unknown) => {
      // Starting threw (a client with no API address, say): there is no session to wait for.
      const thrown = reportThrown("useAuth", e)
      if (!active) return
      setError(thrown)
      setLoading(false)
    })

    // Subscribe to future changes
    const { data: { subscription } } = client.auth.onAuthStateChange(
      (_event: AuthChangeEvent, newSession: Session | null) => setSession(newSession),
    )

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [client])

  const methods = useAuthMethods(client.auth)
  return { user: session?.user ?? null, session, loading, error, ...methods }
}

type AuthMethods = Omit<UseAuthReturn, "user" | "session" | "loading" | "error">

/**
 * The sign-in and sign-out calls, made once per auth client so each keeps its identity across
 * renders and can be an effect dependency (0.9.1 release test, RB10: `useQuery`'s `refetch` was
 * rebuilt every render and looped an effect that listed it).
 */
function useAuthMethods(auth: AuthClient): AuthMethods {
  return useMemo<AuthMethods>(() => ({
    signUp: (creds) => auth.signUp(creds),
    signIn: (creds) => auth.signInWithPassword(creds),
    signInWithPasskey: (options) => auth.signInWithPasskey(options),
    signInWithOAuth: (opts) => auth.signInWithOAuth(opts),
    signInWithSSO: (params) => auth.signInWithSSO(params),
    signInWithOtp: (opts) => auth.signInWithOtp(opts),
    signOut: () => auth.signOut(),
  }), [auth])
}
