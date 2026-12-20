import { createSignal, onMount, onCleanup } from "solid-js"
import type { Accessor } from "solid-js"
import type { AugmentedDatabase, AnyDatabase, AuthRedirectError, SignInWithPasskeyOptions, SupatypeError, User, Session, AuthChangeEvent } from "@supatype/client"
import { reportThrown, startOAuthRedirect } from "@supatype/client/bindings"
import { useSupatype } from "./context.js"

export interface AuthResult {
  user: Accessor<User | null>
  session: Accessor<Session | null>
  loading: Accessor<boolean>
  /** The sign-in the auth server refused and reported in the page's URL, or null. */
  error: Accessor<AuthRedirectError | null>
  signIn: (email: string, password: string) => Promise<{ error: SupatypeError | null }>
  /** A null `data.session` with a user means the project wants the email confirmed first. */
  signUp: (email: string, password: string) => Promise<{
    data: { session: Session | null; user: User | null }
    error: SupatypeError | null
  }>
  signOut: () => Promise<{ error: SupatypeError | null }>
  /** Send the browser to the provider; a refusal (provider not enabled) is returned instead. */
  signInWithOAuth: (provider: string) => Promise<{ error: SupatypeError | null }>
  /** Sign in with a passkey (WebAuthn), discoverable by default or limited to an email. */
  signInWithPasskey: (options?: SignInWithPasskeyOptions | undefined) => Promise<{
    data: { session: Session | null; user: User | null }
    error: SupatypeError | null
  }>
  resetPassword: (email: string) => Promise<{ error: SupatypeError | null }>
}

export function createAuth<TDatabase extends AnyDatabase = AugmentedDatabase>(): AuthResult {
  const client = useSupatype<TDatabase>()
  const [user, setUser] = createSignal<User | null>(null)
  const [session, setSession] = createSignal<Session | null>(null)
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal<AuthRedirectError | null>(null)

  let unsubscribe: (() => void) | null = null

  onMount(async () => {
    // Subscribe before awaiting anything: a cleanup while the client is still starting can only
    // remove a listener that already exists.
    const { data: { subscription } } = client.auth.onAuthStateChange((_event: AuthChangeEvent, newSession: Session | null) => {
      setSession(() => newSession)
      setUser(() => newSession?.user ?? null)
    })
    unsubscribe = () => subscription.unsubscribe()

    try {
      // The initial session, once the client has finished any sign-in the page's URL carries
      const { error: redirectError } = await client.auth.initialize()
      setError(() => redirectError)
      const { data } = await client.auth.getSession()
      if (data.session) {
        setSession(() => data.session)
        setUser(() => data.session!.user)
      }
    } catch (e) {
      // Starting threw (a client with no API address, say): there is no session to wait for.
      const thrown = reportThrown("createAuth", e)
      setError(() => thrown)
    }
    setLoading(false)
  })

  onCleanup(() => {
    unsubscribe?.()
  })

  const signIn = async (email: string, password: string) => {
    const { error } = await client.auth.signInWithPassword({ email, password })
    return { error }
  }

  const signUp = (email: string, password: string) => client.auth.signUp({ email, password })

  const signOut = async () => {
    const { error } = await client.auth.signOut()
    return { error }
  }

  const signInWithOAuth = (provider: string) => startOAuthRedirect(client.auth, provider)

  const signInWithPasskey = (options?: SignInWithPasskeyOptions) => client.auth.signInWithPasskey(options)

  const resetPassword = async (email: string) => {
    const { error } = await client.auth.resetPasswordForEmail(email)
    return { error }
  }

  return { user, session, loading, error, signIn, signUp, signOut, signInWithOAuth, signInWithPasskey, resetPassword }
}
