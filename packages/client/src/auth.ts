import type {
  AuthChangeEvent,
  AuthFlowType,
  AuthMFAChallengeResponse,
  AuthMFAEnrollResponse,
  AuthMFAListFactorsResponse,
  AuthStorage,
  Factor,
  OtpType,
  Session,
  SignInWithPasskeyOptions,
  SignInWithSSOCredentials,
  SignInWithSSOOptions,
  SignInWithSSOResult,
  User,
  UserIdentity,
} from "./types.js"
import {
  parsePasskeyAuthenticationResponse,
  requestPasskeyAssertion,
} from "./passkey.js"
import {
  createCodeChallengeS256,
  generateCodeVerifier,
  PKCE_METHOD_S256,
} from "./pkce.js"
import { fetchWithRetry, type RequestTransport } from "./fetch-with-retry.js"
import {
  browserHref,
  carriesImplicitResult,
  cleanBrowserUrl,
  redirectParam,
  redirectParams,
  type RedirectParams,
} from "./auth-redirect.js"
import {
  isJsonObject,
  isNumber,
  isOneOf,
  isShape,
  isString,
  objectOrEmpty,
  readJson,
  readJsonObject,
  type Guard,
} from "./json.js"
import { decodeJwtPayload } from "./jwt.js"
import { isWebAddress } from "./redirect-address.js"
import { rethrowSetupFault } from "./setup-fault.js"
import {
  isDefiniteRefusal,
  longestWaitMs,
  RefreshBackoff,
  retryAfterMs,
  scheduleAt,
  timerDelayMs,
  withTabLock,
  type ScheduledTask,
} from "./refresh-control.js"
import { settle, type Deferred } from "./runtime-env.js"
import { AuthRedirectError, SupatypeError, transportFailure } from "./errors.js"
import { createMcpKeysApi, createOAuthApi, type McpKeysApi, type OAuthApi, type UserCall } from "./auth-oauth.js"

/** `error` is given when `session`'s access token has expired and could not be refreshed. */
export type AuthListener = (event: AuthChangeEvent, session: Session | null, error?: SupatypeError) => void

/** What `refreshSession` answers. */
type RefreshResult = { data: { session: Session | null }; error: SupatypeError | null }

/** What the session store holds. "unreadable" covers no store, a failed read and a corrupt value. */
type Stored = Session | "empty" | "unreadable"

/** How far the server's expiry may be from now plus the lifetime before the two clocks disagree. */
const CLOCK_TOLERANCE_S = 30

/**
 * The expiry of a token just issued. Where the server's time of expiry and the token's lifetime
 * disagree, one of the two clocks is wrong, so the lifetime is counted from its arrival here.
 */
function issuedExpiry(expiresAt: unknown, expiresIn: number): Pick<Session, "expiresAt"> {
  if (expiresAt === undefined) return {}
  const now = Math.floor(Date.now() / 1000)
  const onArrival = now + expiresIn
  const disagrees = expiresIn > 0 && Math.abs(Number(expiresAt) - onArrival) > CLOCK_TOLERANCE_S
  return { expiresAt: disagrees ? onArrival : Number(expiresAt) }
}

/** The OAuth provider's tokens as session fields, leaving off any the auth server did not send. */
function providerTokens(token: unknown, refreshToken: unknown): Pick<Session, "providerToken" | "providerRefreshToken"> {
  return {
    ...(typeof token === "string" && token !== "" && { providerToken: token }),
    ...(typeof refreshToken === "string" && refreshToken !== "" && { providerRefreshToken: refreshToken }),
  }
}

interface AuthClientOptions {
  initialSession?: Session | undefined
  persistSession?: boolean | undefined
  /** Refresh on a timer before the token expires, and at once when it starts expired. Default: true. */
  autoRefreshToken?: boolean | undefined
  /** Refresh an expired access token when a request or `getSession` finds it. Default: true. */
  refreshExpiredToken?: boolean | undefined
  storageKey?: string | undefined
  cookiePrefix?: string | undefined
  /** Custom session store (replaces browser localStorage/cookies when set). */
  storage?: AuthStorage | undefined
  /** How requests are sent. `createClient` passes its fetch, so `timeout` and `retry` apply here too. */
  transport?: RequestTransport | undefined
  /** Finish a sign-in carried by the page's URL on start (browser only). Default: true. */
  detectSessionInUrl?: boolean | undefined
}

const DEFAULT_STORAGE_KEY = "supatype.auth.session"
const DEFAULT_COOKIE_PREFIX = "st"
/** Storage key suffixes for the state an OAuth redirect has to survive. */
const VERIFIER_SUFFIX = "-code-verifier"
const PROVIDER_SUFFIX = "-oauth-provider"
/**
 * What a SAML sign-in is remembered as: the `provider` of an `AuthRedirectError` the auth server
 * sent back in the URL for a sign-in `signInWithSSO` started.
 */
export const SSO_PROVIDER = "sso"

/**
 * The domain `signInWithSSO` looks a provider up by, from what a person typed: the part after the
 * last `@` of a work email, or the whole of a bare domain, trimmed and lower-cased. Null when there
 * is nothing to look up, so a form can refuse it before asking the server.
 *
 * One implementation for `<SSOForm>` and Studio's sign-in, which each had their own and disagreed:
 * Studio found no domain in a bare one, and the form sent a domain typed after `@ ` with its space.
 */
export function ssoDomain(input: string): string | null {
  const value = input.trim().toLowerCase()
  const domain = value.slice(value.lastIndexOf("@") + 1).trim()
  return domain === "" ? null : domain
}
const DEBUG_AUTH = typeof process !== "undefined" && process.env["NEXT_PUBLIC_SUPATYPE_DEBUG_AUTH"] === "1"

/**
 * The auth server's refusal as a `SupatypeError`, with its machine-readable code kept.
 *
 * Two body shapes arrive: `{ code, error_code, msg }` from the API, and the OAuth token endpoint's
 * `{ error, error_description }`, where `error` is the code. The code is what an app branches on
 * (`invalid_credentials`, `weak_password`, `email_not_confirmed`); the numeric `code` in the first
 * shape is only the HTTP status again, so it is not used. Message precedence follows supabase-js.
 */
function authErrorFromBody(body: Record<string, unknown>, status: number): SupatypeError {
  const text = (key: string): string | undefined => {
    const value = body[key]
    return typeof value === "string" && value !== "" ? value : undefined
  }
  const code = text("error_code") ?? text("error")
  const message =
    text("msg") ?? text("message") ?? text("error_description") ?? text("error") ??
    `Auth request failed (HTTP ${status})`
  return new SupatypeError({ message, status, ...(code !== undefined && { code }) })
}

/** The assurance levels the client reports; the server's unused `aal3` reads as unknown. */
const isAal = isOneOf(["aal1", "aal2"])
/** One entry of the JWT's `amr` claim: how the session was authenticated, and when. */
const isAmrEntry = isShape({ method: isString })
/** The factor types and states supatype-auth defines (internal/auth/models/factor.go). */
const isFactorType = isOneOf(["totp", "phone", "webauthn"])
const isFactorStatus = isOneOf(["verified", "unverified"])

/** The assurance level and the authentication methods an access token's claims carry. */
function assuranceClaims(claims: Record<string, unknown>): {
  currentLevel: "aal1" | "aal2" | null
  methods: string[]
} {
  const aal = claims["aal"]
  const amr = claims["amr"]
  return {
    currentLevel: isAal(aal) ? aal : null,
    methods: Array.isArray(amr) ? amr.filter(isAmrEntry).map((entry) => entry.method) : [],
  }
}

/** The value under `first` when the guard accepts it, else the one under `second`, else undefined. */
function eitherKey<T>(
  body: Record<string, unknown>,
  first: string,
  second: string,
  guard: Guard<T>,
): T | undefined {
  const a = body[first]
  if (guard(a)) return a
  const b = body[second]
  return guard(b) ? b : undefined
}

/** `appMetadata` as `app_metadata`: the key `_parseUser` and its helpers read. */
function snakeCaseKey(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
}

/** A stored object with each camelCase key also under its snake_case name, unless that is set. Shallow. */
function withSnakeKeys(stored: Record<string, unknown>): Record<string, unknown> {
  const normalized = { ...stored }
  for (const [key, value] of Object.entries(stored)) {
    const snake = snakeCaseKey(key)
    if (snake !== key && stored[snake] === undefined) normalized[snake] = value
  }
  return normalized
}

/** The `is_anonymous` claim of an access token, or undefined when it has none. */
function anonymousClaim(accessToken: string): boolean | undefined {
  const claim = decodeJwtPayload(accessToken.split(".")[1] ?? "")?.["is_anonymous"]
  return typeof claim === "boolean" ? claim : undefined
}

/**
 * A stored user with its camelCase keys copied to the snake_case ones `_parseUser` reads, so a user
 * this client wrote (`isAnonymous`, `identities[].userId`, ...) survives a restore. A user stored
 * without the anonymous flag takes it from the token's claim.
 */
function snakeCaseUser(user: Record<string, unknown>, accessToken: string): Record<string, unknown> {
  const normalized = withSnakeKeys(user)
  for (const list of ["identities", "factors"] as const) {
    const items = user[list]
    if (Array.isArray(items)) normalized[list] = items.map((i) => (isJsonObject(i) ? withSnakeKeys(i) : i))
  }
  if (normalized["is_anonymous"] === undefined) {
    const claim = anonymousClaim(accessToken)
    if (claim !== undefined) normalized["is_anonymous"] = claim
  }
  return normalized
}

/** Which sessions a sign-out ends: all of the user's, this device's only, or all but this one. */
export type SignOutScope = "global" | "local" | "others"

export class AuthClient {
  private readonly urlSource: Deferred<string>
  private readonly baseHeadersSource: Deferred<Record<string, string>>
  private currentSession: Session | null = null
  private readonly listeners = new Map<string, AuthListener>()
  private listenerIdCounter = 0
  private readonly persistSession: boolean
  /** False leaves every refresh to `ensureValidSession`, which each request calls first. */
  private readonly autoRefreshToken: boolean
  /** False makes `ensureValidSession` leave an expired session as it is, for the server to refuse. */
  private readonly refreshExpiredToken: boolean
  private readonly storageKey: string
  private readonly cookieName: string
  private readonly storage: AuthStorage | null
  /** The client's fetch, with its timeout; only reads are retried. */
  private readonly send: RequestTransport
  /** When true, session is also mirrored to document.cookie (browser default path only). */
  private readonly useCookies: boolean
  /** Resolves when async storage hydration and any sign-in carried by the page's URL complete. */
  private readonly ready: Promise<void>
  /** What `ready` settles with: the refusal the page's URL reported, if any. */
  private readonly initialized: Promise<{ error: AuthRedirectError | null }>
  /** Pending auto-refresh timer; refreshes the access token shortly before it expires. */
  private refreshTimer: ScheduledTask | null = null
  /** Dedupes concurrent refresh attempts (getSession, auto-refresh, refreshSession). */
  private refreshInFlight: Promise<RefreshResult> | null = null
  /** The wait after a refresh that failed without being refused. */
  private readonly backoff = new RefreshBackoff()
  /** Why the last such refresh failed, until one succeeds or the session changes. */
  private refreshFailure: SupatypeError | null = null
  /** The refresh token the store was last known to hold for us. Empty now means signed out. */
  private storedToken: string | null = null
  /** Another user has signed in through the store since: it is theirs, and we leave it alone. */
  private displaced = false
  /** In-memory PKCE code_verifier for the in-flight OAuth / OTP redirect. */
  private codeVerifier: string | null = null

  /**
   * `url` and `baseHeaders` may be functions, read for each request. `createClient` passes
   * functions, so a client made before the page has said where the API is fails only at a request.
   */
  constructor(url: Deferred<string>, baseHeaders: Deferred<Record<string, string>>, opts: AuthClientOptions = {}) {
    this.urlSource = url
    this.baseHeadersSource = baseHeaders
    this.persistSession = opts.persistSession ?? true
    this.autoRefreshToken = opts.autoRefreshToken ?? true
    this.refreshExpiredToken = opts.refreshExpiredToken ?? true
    this.storageKey = opts.storageKey ?? DEFAULT_STORAGE_KEY
    const cookiePrefix = opts.cookiePrefix ?? DEFAULT_COOKIE_PREFIX
    this.cookieName = `${cookiePrefix}-auth-token`
    this.useCookies = opts.storage === undefined
    this.storage = opts.storage ?? this.getBrowserStorage()
    const transport = opts.transport ?? ((url, init) => fetchWithRetry(url, { ...init, retry: false }))
    // Every auth answer is small, so the timeout covers its body too: a stalled one cannot hold a
    // refresh, and the tab lock with it, for ever.
    this.send = (url, init) => transport(url, { ...init, wholeBody: true })
    this.followOtherTabs()

    const hydrated = this.loadInitialSession(opts)
    this.initialized = opts.detectSessionInUrl === false
      ? hydrated.then(() => ({ error: null }))
      : hydrated.then(() => this.completeRedirect())
    this.ready = this.initialized.then(() => undefined)
    // Keep the access token fresh while the app is open (and refresh immediately
    // if a persisted session loaded already expired).
    this.scheduleAutoRefresh()
    if (this.autoRefreshToken && this.currentSession !== null && this.isAccessTokenExpired(this.currentSession)) {
      void this.ensureValidSession()
    }
  }

  /** One request to the auth server as the signed-in user, for the OAuth and MCP key routes. */
  private readonly userCall: UserCall = async (path, init) => {
    await this.ready
    await this.ensureValidSessionInternal()
    const session = this.currentSession
    if (session === null) return { body: null, error: new SupatypeError({ message: "Not authenticated", status: 401 }) }
    try {
      const res = await this.send(`${this.url}${path}`, {
        method: init?.method ?? "GET",
        headers: {
          ...this.baseHeaders,
          ...(init?.body !== undefined && { "Content-Type": "application/json" }),
          Authorization: `Bearer ${session.accessToken}`,
        },
        ...(init?.body !== undefined && { body: JSON.stringify(init.body) }),
      })
      if (!res.ok) return { body: null, error: await this._parseError(res) }
      return { body: await res.json().catch(() => null), error: null }
    } catch (err) {
      return { body: null, error: transportFailure(err) }
    }
  }

  /** Answer an OAuth authorization request, and list or cut off the apps the user has approved. */
  readonly oauth: OAuthApi = createOAuthApi(this.userCall)

  /** The user's own MCP API keys. */
  readonly mcpKeys: McpKeysApi = createMcpKeysApi(this.userCall)

  /** The auth address, read now. */
  private get url(): string {
    return settle(this.urlSource)
  }

  /** The anon headers every auth request starts from, read now. */
  private get baseHeaders(): Record<string, string> {
    return settle(this.baseHeadersSource)
  }

  /** The session the client starts with: the one passed in, else the persisted one. */
  private loadInitialSession(opts: AuthClientOptions): Promise<void> {
    if (opts.initialSession !== undefined) {
      this.currentSession = opts.initialSession
      if (DEBUG_AUTH) {
        console.debug("[supatype:auth] constructor initialSession provided", {
          hasSession: true,
          userId: opts.initialSession.user.id,
        })
      }
      return this.persistSession ? this.takeOverStore(opts.initialSession) : Promise.resolve()
    }
    if (!this.persistSession) return Promise.resolve()
    if (opts.storage !== undefined) return this.hydrateFromStorage()
    this.currentSession = this.loadPersistedSession()
    if (this.currentSession !== null) void this.confirmStored(this.currentSession.refreshToken)
    if (DEBUG_AUTH) {
      console.debug("[supatype:auth] constructor loaded persisted session", {
        hasSession: this.currentSession !== null,
        userId: this.currentSession?.user.id ?? null,
        storageKey: this.storageKey,
        cookieName: this.cookieName,
      })
    }
    return Promise.resolve()
  }

  /**
   * An `initialSession` is a deliberate sign-in: a store still holding another user's older session
   * is taken over, so that this user's refreshed tokens are saved. A stale one takes nothing over.
   */
  private async takeOverStore(session: Session): Promise<void> {
    const stored = await this.readStored()
    if (typeof stored !== "string" && this.supersedes(session, stored) && this.holds(session)) {
      this.syncPersistedSession(session)
    } else {
      await this.confirmStored(session.refreshToken)
    }
  }

  /** Whether `session` is another user's than the `stored` one, and expires later. */
  private supersedes(session: Session, stored: Session): boolean {
    const later = (this.sessionExpiresAtMs(session) ?? 0) > (this.sessionExpiresAtMs(stored) ?? 0)
    return later && stored.user.id !== session.user.id
  }

  /**
   * The store is known to hold `token` only once it is read back from it. One that keeps nothing,
   * or a session that lives in the cookie alone, is never later taken for signed out.
   */
  private async confirmStored(token: string): Promise<void> {
    try {
      const raw = await this.readStorageItem(this.storageKey)
      if (raw !== null && this.parsePersistedSession(raw)?.refreshToken === token) this.storedToken = token
    } catch {
      // A store that cannot be read confirms nothing.
    }
  }

  /** Resolves when the client has its starting session (storage hydrated, any URL sign-in done). */
  whenReady(): Promise<void> {
    return this.ready
  }

  /**
   * Wait for the client's start, and learn whether a sign-in in the page's URL was refused.
   *
   * The same shape as supabase-js's `initialize()`. A refused OAuth sign-in comes back as
   * `?error=...&error_description=...`; this is where an app (or `useAuth`) reads it.
   */
  initialize(): Promise<{ error: AuthRedirectError | null }> {
    return this.initialized
  }

  /**
   * Finish the sign-in the page's URL carries, as supabase-js's `detectSessionInUrl` does.
   *
   * The session held is set aside first, so a new sign-in is announced as `SIGNED_IN`. A refused
   * one leaves this page signed out, so that nothing it does next acts as whoever was signed in. The
   * store is left alone: anyone can send a link that carries an error.
   */
  private async completeRedirect(): Promise<{ error: AuthRedirectError | null }> {
    const href = browserHref()
    if (href === null || !(await this.isAuthRedirect(href))) return { error: null }
    const provider = await this.takeFlowItem(PROVIDER_SUFFIX)
    this.currentSession = null
    const { error } = await this.getSessionFromUrl(href).catch((err: unknown) => ({
      error: new SupatypeError({ message: err instanceof Error ? err.message : "Could not finish the sign-in" }, { cause: err }),
    }))
    cleanBrowserUrl(href)
    if (error === null) return { error: null }
    if (this.currentSession === null) this.dropLocally()
    return { error: new AuthRedirectError({ ...error.toJSON(), ...(provider !== null && { provider }) }, { cause: error }) }
  }

  /** A URL with tokens or a refusal, or with a `code` for a PKCE flow this client started. */
  private async isAuthRedirect(href: string): Promise<boolean> {
    const params = redirectParams(href)
    if (params === null) return false
    if (carriesImplicitResult(params)) return true
    return redirectParam(params, "code") !== null && (await this.readCodeVerifier()) !== null
  }

  private async hydrateFromStorage(): Promise<void> {
    try {
      const session = await this.loadPersistedSessionAsync()
      if (session === null) return
      this.currentSession = session
      this.storedToken = session.refreshToken
      this.scheduleAutoRefresh()
      if (this.isAccessTokenExpired(session)) {
        await this.ensureValidSessionInternal()
      }
      // As it is now: the refresh may have replaced it, or been refused and signed out.
      if (this.currentSession === null) return
      this._emitEvent("SIGNED_IN", this.currentSession)
      if (DEBUG_AUTH) {
        console.debug("[supatype:auth] hydrated session from custom storage", {
          userId: session.user.id,
          storageKey: this.storageKey,
        })
      }
    } catch {
      // Corrupt or unavailable storage, treat as signed out.
    }
  }

  /** Milliseconds since epoch when the access token expires (with optional skew). */
  private sessionExpiresAtMs(session: Session): number | null {
    if (session.expiresAt !== undefined) return session.expiresAt * 1000
    const exp = this.jwtExpMs(session.accessToken)
    if (exp !== null) return exp
    return null
  }

  private jwtExpMs(accessToken: string): number | null {
    const parts = accessToken.split(".")
    if (parts.length !== 3) return null
    const exp = decodeJwtPayload(parts[1]!)?.["exp"]
    return typeof exp === "number" ? exp * 1000 : null
  }

  private isAccessTokenExpired(session: Session, skewMs = 0): boolean {
    const expiresAtMs = this.sessionExpiresAtMs(session)
    if (expiresAtMs === null) return false
    return Date.now() >= expiresAtMs - skewMs
  }

  /**
   * Refresh when the access token is expired. A refresh the auth server refuses signs out. One that
   * fails any other way keeps the session, expired token and all, and is tried again later:
   * `getSession` says so in its `error`.
   * Safe to call before REST/RPC requests; no-op when signed out or token is valid.
   */
  async ensureValidSession(): Promise<void> {
    await this.ready
    return this.ensureValidSessionInternal()
  }

  private async ensureValidSessionInternal(): Promise<void> {
    const session = this.currentSession
    if (session === null || !this.isAccessTokenExpired(session)) return
    // Sent as it is: a refresh nobody can store spends a refresh token someone else holds.
    if (!this.refreshExpiredToken) return
    if (!session.refreshToken?.trim()) {
      this._setSession(null)
      return
    }
    if (this.backoff.waiting) return
    await this.refreshOnce()
  }

  /**
   * Refresh after the server refused `refusedToken` as expired or invalid, whatever the local clock
   * says of it. True when the session now holds a different token, so a request refused with that
   * one is worth sending again; false when signed out, when the refresh failed or handed back the
   * same token, or when this client leaves expired sessions for the server to refuse.
   */
  async refreshRefusedSession(refusedToken: string): Promise<boolean> {
    await this.ready
    const session = this.currentSession
    if (session === null) return false
    // Another request's refresh has already replaced it.
    if (session.accessToken !== refusedToken) return true
    if (!this.refreshExpiredToken || this.backoff.waiting) return false
    await this.refreshOnce()
    const token = this.currentAccessToken
    return token !== null && token !== refusedToken
  }

  /**
   * One refresh at a time: a second caller is given the answer of the one in flight, and another
   * tab waits its turn and then finds the session already refreshed. No lock is taken where no other
   * tab shares the store, as on a server, where it would be shared by every user's client.
   */
  private refreshOnce(): Promise<RefreshResult> {
    const shared = this.persistSession && typeof document !== "undefined" && this.storage !== null
    const refresh = (): Promise<RefreshResult> => this.refreshHeld()
    this.refreshInFlight ??= (shared ? withTabLock(`supatype-auth:${this.storageKey}`, refresh) : refresh()).finally(
      () => {
        this.refreshInFlight = null
      },
    )
    return this.refreshInFlight
  }

  /** Refresh the session held, unless another tab has signed it out or already refreshed it. */
  private async refreshHeld(): Promise<RefreshResult> {
    const stored = await this.readStored()
    if (this.signedOutElsewhere(stored)) this.dropLocally()
    const adopted = this.adoptIfNewer(stored)
    const held = this.currentSession
    if (held === null) return { data: { session: null }, error: null }
    if (adopted && !this.isAccessTokenExpired(held)) return { data: { session: held }, error: null }
    return this.exchangeRefreshToken(held)
  }

  /** Schedule a token refresh ~60s before the current session expires. */
  private scheduleAutoRefresh(): void {
    this.stopRefreshTimer()
    if (!this.autoRefreshToken || typeof setTimeout === "undefined") return
    const session = this.currentSession
    if (session === null || !session.refreshToken) return

    const expiryMs = this.sessionExpiresAtMs(session)
    this.startRefreshTimer(timerDelayMs(expiryMs === null ? (session.expiresIn || 3600) * 1000 : expiryMs - Date.now()))
  }

  private startRefreshTimer(delayMs: number): void {
    this.stopRefreshTimer()
    const due = this.currentSession?.refreshToken
    this.refreshTimer = scheduleAt(Date.now() + delayMs, () => {
      this.refreshTimer = null
      // A client that leaves expired sessions for the server to refuse does not refresh them.
      if (!this.refreshExpiredToken) return
      // Nothing to hand a failure to here: it is kept for `getSession`, and the timer set again.
      // The start this waits for may have refreshed it already, or been told to wait.
      const stillDue = (): boolean => this.currentSession?.refreshToken === due && !this.backoff.waiting
      void this.ready.then(() => (stillDue() ? this.refreshOnce() : null)).catch(() => undefined)
    })
  }

  private stopRefreshTimer(): void {
    this.refreshTimer?.cancel()
    this.refreshTimer = null
  }

  async signUp(credentials: {
    email: string
    password: string
    options?: { data?: Record<string, unknown> } | undefined
  }): Promise<{
    data: { session: Session | null; user: User | null }
    error: SupatypeError | null
  }> {
    const body: Record<string, unknown> = {
      email: credentials.email,
      password: credentials.password,
    }
    if (credentials.options?.data !== undefined) {
      body["data"] = credentials.options.data
    }
    const res = await this.send(`${this.url}/signup`, {
      method: "POST",
      headers: this.baseHeaders,
      body: JSON.stringify(body),
    })
    return this._parseAuthResponse(res)
  }

  async signInWithPassword(credentials: {
    email: string
    password: string
    /** `captchaToken` is the provider widget's answer, which a project with captcha on requires. */
    options?: { captchaToken?: string | undefined } | undefined
  }): Promise<{
    data: { session: Session | null; user: User | null }
    error: SupatypeError | null
  }> {
    const captchaToken = credentials.options?.captchaToken
    const res = await this.send(`${this.url}/token?grant_type=password`, {
      method: "POST",
      headers: this.baseHeaders,
      body: JSON.stringify({
        email: credentials.email,
        password: credentials.password,
        ...(captchaToken !== undefined && { supatype_meta_security: { captcha_token: captchaToken } }),
      }),
    })
    return this._parseAuthResponse(res)
  }

  /**
   * Sign in with a passkey (WebAuthn), without an email: the authenticator picks an account
   * through a discoverable credential. Pass `email` for email-first, which limits the prompt to
   * that account's passkeys. Returns the same session shape as password sign-in; accounts with
   * verified MFA factors are still AAL1 until they complete their MFA challenge.
   */
  async signInWithPasskey(options?: SignInWithPasskeyOptions | undefined): Promise<{
    data: { session: Session | null; user: User | null }
    error: SupatypeError | null
  }> {
    const email = options?.email?.trim()
    const optionsRes = await this.send(`${this.url}/passkeys/authentication/options`, {
      method: "POST",
      headers: this.baseHeaders,
      body: JSON.stringify(email !== undefined && email !== "" ? { email } : {}),
    })
    if (!optionsRes.ok) {
      return { data: { session: null, user: null }, error: await this._parseError(optionsRes) }
    }
    let assertion: Record<string, unknown>
    try {
      const parsed = parsePasskeyAuthenticationResponse(await readJsonObject(optionsRes))
      assertion = await requestPasskeyAssertion(parsed.options)
      const verifyRes = await this.send(`${this.url}/passkeys/authentication/verify`, {
        method: "POST",
        headers: this.baseHeaders,
        body: JSON.stringify({ challenge_id: parsed.challengeId, credential_response: assertion }),
      })
      return await this._parseAuthResponse(verifyRes)
    } catch (err) {
      if (err instanceof SupatypeError) {
        return { data: { session: null, user: null }, error: err }
      }
      return { data: { session: null, user: null }, error: transportFailure(err) }
    }
  }

  async signInAnonymously(credentials?: {
    options?: {
      data?: Record<string, unknown> | undefined
      captchaToken?: string | undefined
    } | undefined
  }): Promise<{
    data: { session: Session | null; user: User | null }
    error: SupatypeError | null
  }> {
    const body: Record<string, unknown> = {}
    if (credentials?.options?.data !== undefined) {
      body["data"] = credentials.options.data
    }
    if (credentials?.options?.captchaToken !== undefined) {
      body["supatype_meta_security"] = { captcha_token: credentials.options.captchaToken }
    }
    const res = await this.send(`${this.url}/signup`, {
      method: "POST",
      headers: this.baseHeaders,
      body: JSON.stringify(body),
    })
    return this._parseAuthResponse(res)
  }

  /**
   * An auth endpoint, carrying the caller's redirect as `redirect_to` in the query string. The
   * server reads it from there (or a header) and never from a JSON body, so a redirect sent in the
   * body is dropped in silence and the email links to SITE_URL instead.
   */
  private endpoint(path: string, redirectTo: string | undefined): URL {
    const url = new URL(`${this.url}${path}`)
    if (redirectTo !== undefined) url.searchParams.set("redirect_to", redirectTo)
    return url
  }

  async signInWithOAuth(opts: {
    provider: string
    options?: {
      redirectTo?: string | undefined
      /** Default: `implicit` (web-compatible). Pass `pkce` for mobile / RN. */
      flowType?: AuthFlowType | undefined
      scopes?: string | undefined
      /**
       * Extra `/authorize` query parameters, sent as given. The flow's own (`provider`,
       * `redirect_to`, `scopes`, the PKCE challenge) are set after these and cannot be replaced.
       */
      queryParams?: Record<string, string> | undefined
    } | undefined
  }): Promise<{
    data: { url: string; provider: string }
    error: SupatypeError | null
  }> {
    // The server answers /authorize for a disabled provider with a bare JSON 400, which a browser
    // navigating there shows as raw text; asking first lets the caller show a message instead.
    if (await this.providerDisabled(opts.provider)) {
      const message = `Sign-in with ${opts.provider} is not enabled for this project.`
      return { data: { url: "", provider: opts.provider }, error: new SupatypeError({ message, status: 400, code: "provider_disabled" }) }
    }
    await this.writeFlowItem(PROVIDER_SUFFIX, opts.provider)
    const url = this.endpoint("/authorize", opts.options?.redirectTo)
    for (const [key, value] of Object.entries(opts.options?.queryParams ?? {})) {
      if (!url.searchParams.has(key)) url.searchParams.set(key, value)
    }
    url.searchParams.set("provider", opts.provider)
    if (opts.options?.scopes !== undefined) {
      url.searchParams.set("scopes", opts.options.scopes)
    }
    const flowType = opts.options?.flowType ?? "implicit"
    if (flowType === "pkce") {
      for (const [key, value] of Object.entries(await this.beginPkce())) url.searchParams.set(key, value)
    }
    return { data: { url: url.toString(), provider: opts.provider }, error: null }
  }

  /**
   * Sign in with SAML single sign-on, through the identity provider registered for the user's email
   * domain, or one named by its ID.
   *
   * Asks `POST /sso` for the identity provider's URL and sends the browser there, unless
   * `skipBrowserRedirect` is set or there is no browser. The identity provider returns the user to
   * the auth server, which sends them on to `redirectTo`; the client finishes the sign-in on start,
   * as it does for OAuth. A refusal (no provider for the domain, a disabled one) is returned and the
   * page stays put.
   *
   * PKCE by default (`flowType`), unlike `signInWithOAuth`: the sign-in comes back as a `?code=`
   * this browser exchanges with its stored verifier.
   */
  async signInWithSSO(params: SignInWithSSOCredentials): Promise<SignInWithSSOResult> {
    const res = await this.send(`${this.url}/sso`, {
      method: "POST",
      headers: this.baseHeaders,
      body: JSON.stringify(await this.ssoRequestBody(params)),
    })
    if (!res.ok) return { data: { url: "" }, error: await this._parseError(res) }
    const url = (await readJsonObject(res))["url"]
    if (typeof url !== "string" || !isWebAddress(url)) {
      const fault = typeof url !== "string" || url === "" ? "without a sign-in URL" : "with a sign-in URL that is not a web address"
      return { data: { url: "" }, error: new SupatypeError({ message: `The auth server answered /sso ${fault}`, status: res.status }) }
    }
    await this.writeFlowItem(PROVIDER_SUFFIX, SSO_PROVIDER)
    if (params.options?.skipBrowserRedirect !== true && typeof window !== "undefined") window.location.assign(url)
    return { data: { url }, error: null }
  }

  /** The `/sso` body: the domain or the provider's ID, the caller's options, and any PKCE challenge. */
  private async ssoRequestBody(params: SignInWithSSOCredentials): Promise<Record<string, unknown>> {
    const opts: SignInWithSSOOptions = params.options ?? {}
    const body: Record<string, unknown> = params.domain !== undefined ? { domain: params.domain } : { provider_id: params.providerId }
    // A fetch cannot follow the server's 303 to another origin, so ask for the URL as JSON.
    body["skip_http_redirect"] = true
    if (opts.redirectTo !== undefined) body["redirect_to"] = opts.redirectTo
    if (opts.captchaToken !== undefined) body["supatype_meta_security"] = { captcha_token: opts.captchaToken }
    if (opts.studio === true) body["studio"] = true
    const flowType = opts.flowType ?? "pkce"
    return flowType === "pkce" ? { ...body, ...(await this.beginPkce()) } : body
  }

  /**
   * True only when the server's `/settings` list the provider as off. A provider they do not list
   * (a `custom:` one) or settings that cannot be read leave the decision to `/authorize`. Looked up
   * in lower case, as `/authorize` resolves it, so `GitHub` is refused exactly when `github` is.
   */
  private async providerDisabled(provider: string): Promise<boolean> {
    try {
      const res = await this.send(`${this.url}/settings`, { headers: this.baseHeaders })
      if (!res.ok) return false
      const external = objectOrEmpty((await readJsonObject(res))["external"])
      return external[provider.toLowerCase()] === false
    } catch {
      return false
    }
  }

  /**
   * Apply tokens from an OAuth / deep-link redirect (implicit grant) or restore a session.
   * Fetches `/user` to hydrate the user object, then persists via the configured storage.
   */
  async setSession(params: {
    accessToken: string
    refreshToken: string
    /** The OAuth provider's tokens, when the redirect that carried this session had them. */
    providerToken?: string | undefined
    providerRefreshToken?: string | undefined
  }): Promise<{
    data: { session: Session | null; user: User | null }
    error: SupatypeError | null
  }> {
    const res = await this.send(`${this.url}/user`, {
      headers: {
        ...this.baseHeaders,
        Authorization: `Bearer ${params.accessToken}`,
      },
    })
    if (!res.ok) {
      return {
        data: { session: null, user: null },
        error: await this._parseError(res),
      }
    }
    const user = await this._readUser(res)
    const session: Session = {
      accessToken: params.accessToken,
      refreshToken: params.refreshToken,
      tokenType: "bearer",
      expiresIn: 3600,
      ...providerTokens(params.providerToken, params.providerRefreshToken),
      user,
    }
    const exp = this.decodeJwtExp(params.accessToken)
    if (exp !== null) {
      session.expiresAt = exp
      session.expiresIn = Math.max(0, exp - Math.floor(Date.now() / 1000))
    }
    this.displaced = false
    this._setSession(session)
    return { data: { session, user }, error: null }
  }

  /**
   * Exchange a PKCE auth code for a session (`POST /token?grant_type=pkce`).
   * Requires a prior PKCE sign-in in this browser (`signInWithSSO`, or `signInWithOAuth` or OTP with
   * `flowType: "pkce"`), so the matching `code_verifier` is available in memory / storage.
   */
  async exchangeCodeForSession(authCode: string): Promise<{
    data: { session: Session | null; user: User | null }
    error: SupatypeError | null
  }> {
    const verifier = await this.readCodeVerifier()
    if (verifier === null) {
      return {
        data: { session: null, user: null },
        error: new SupatypeError({
          message: "Missing PKCE code_verifier. Start the sign-in (SSO, or OAuth with flowType: \"pkce\") in this browser first.",
          status: 400,
        }),
      }
    }
    const res = await this.send(`${this.url}/token?grant_type=pkce`, {
      method: "POST",
      headers: this.baseHeaders,
      body: JSON.stringify({
        auth_code: authCode,
        code_verifier: verifier,
      }),
    })
    await this.clearCodeVerifier()
    return this._parseAuthResponse(res)
  }

  /**
   * Parse an OAuth / magic-link redirect URL and establish a session.
   * Supports PKCE (`?code=`) and implicit (`#access_token=` / query tokens).
   */
  async getSessionFromUrl(url: string): Promise<{
    data: { session: Session | null; user: User | null }
    error: SupatypeError | null
  }> {
    const params = redirectParams(url)
    if (params === null) {
      return {
        data: { session: null, user: null },
        error: new SupatypeError({ message: `Invalid redirect URL: ${url}`, status: 400 }),
      }
    }
    const { query, fragment: hashParams } = params

    // A refused link comes back with the same fields as a refused request, in the URL instead.
    const redirectError = { ...Object.fromEntries(hashParams), ...Object.fromEntries(query) }
    if (redirectError["error_description"] || redirectError["error"]) {
      return { data: { session: null, user: null }, error: authErrorFromBody(redirectError, 400) }
    }

    // The auth server marks the link it sent with `type`; a recovery link signs the user in so they
    // can choose a new password, and the app needs to know that is why they arrived.
    const recovery = (hashParams.get("type") ?? query.get("type")) === "recovery"
    return this.announceRecovery(await this.sessionFromRedirect(params), recovery)
  }

  /** The session a redirect carries: a PKCE code to exchange, or implicit-grant tokens. */
  private async sessionFromRedirect(params: RedirectParams): Promise<{
    data: { session: Session | null; user: User | null }
    error: SupatypeError | null
  }> {
    const code = params.query.get("code") ?? params.fragment.get("code")
    if (code !== null && code !== "") {
      return this.exchangeCodeForSession(code)
    }

    const accessToken = redirectParam(params, "access_token")
    const refreshToken = redirectParam(params, "refresh_token")
    if (accessToken !== null && refreshToken !== null) {
      return this.setSession({
        accessToken,
        refreshToken,
        providerToken: redirectParam(params, "provider_token") ?? undefined,
        providerRefreshToken: redirectParam(params, "provider_refresh_token") ?? undefined,
      })
    }

    return {
      data: { session: null, user: null },
      error: new SupatypeError({
        message: "No auth code or tokens found in redirect URL",
        status: 400,
      }),
    }
  }

  /**
   * Emit `PASSWORD_RECOVERY` once a recovery link or code has produced a session.
   *
   * After the `SIGNED_IN` that establishing the session already emitted, as `MFA_CHALLENGE_VERIFIED`
   * follows it, so a listener keyed on sign-in still sees one and a reset page can key on this.
   */
  private announceRecovery<T extends { data: { session: Session | null }; error: SupatypeError | null }>(
    result: T,
    recovery: boolean,
  ): T {
    if (recovery && result.error === null && result.data.session !== null) {
      this._emitEvent("PASSWORD_RECOVERY", result.data.session)
    }
    return result
  }

  async signInWithOtp(opts: {
    email?: string | undefined
    phone?: string | undefined
    options?: {
      emailRedirectTo?: string | undefined
      channel?: "sms" | "whatsapp" | undefined
      createUser?: boolean | undefined
    } | undefined
  }): Promise<{ data: { messageId?: string | undefined }; error: SupatypeError | null }> {
    const body: Record<string, unknown> = {
      create_user: opts.options?.createUser ?? true,
    }
    if (opts.email !== undefined) {
      body["email"] = opts.email
    }
    if (opts.phone !== undefined) {
      body["phone"] = opts.phone
      if (opts.options?.channel !== undefined) {
        body["channel"] = opts.options.channel
      }
    }
    const res = await this.send(this.endpoint("/otp", opts.options?.emailRedirectTo).toString(), {
      method: "POST",
      headers: this.baseHeaders,
      body: JSON.stringify(body),
    })
    if (res.ok) {
      const json = await readJsonObject(res)
      return {
        data: {
          ...(json["message_id"] !== undefined && { messageId: String(json["message_id"]) }),
        },
        error: null,
      }
    }
    return { data: {}, error: await this._parseError(res) }
  }

  /**
   * Ends sessions on the server, and this one here too. With no `scope` the server applies
   * `global`, which ends every session the user has. `local` ends only this one. `others` ends all
   * but this one, so this one stays, and `error` says when the server could not be told.
   */
  async signOut(options?: { scope?: SignOutScope | undefined }): Promise<{ error: SupatypeError | null }> {
    const scope = options?.scope
    const error = this.currentSession === null ? null : await this.endOnServer(this.currentSession, scope)
    if (scope === "others") return { error }
    await this.signOutHere()
    return { error: null }
  }

  /** Forget the session, and clear the store unless what it holds is another user's. */
  private async signOutHere(): Promise<void> {
    const held = this.currentSession
    if (held !== null) {
      const stored = await this.readStored()
      if (typeof stored !== "string") this.displaced = stored.user.id !== held.user.id
    }
    this._setSession(null)
  }

  private async endOnServer(session: Session, scope: SignOutScope | undefined): Promise<SupatypeError | null> {
    const query = scope !== undefined ? `?scope=${scope}` : ""
    try {
      const res = await this.send(`${this.url}/logout${query}`, {
        method: "POST",
        headers: { ...this.baseHeaders, Authorization: `Bearer ${session.accessToken}` },
      })
      return res.ok ? null : await this._parseError(res)
    } catch (err) {
      return new SupatypeError({ message: err instanceof Error ? err.message : "Sign-out failed" }, { cause: err })
    }
  }

  /**
   * The session held, refreshed first if its access token has expired. When that could not be done
   * and nothing was refused, the session comes back with an `error`: its token is not good.
   */
  async getSession(): Promise<{
    data: { session: Session | null }
    error: SupatypeError | null
  }> {
    await this.ready
    await this.ensureValidSessionInternal()
    return { data: { session: this.currentSession }, error: this.staleSessionError(this.currentSession) }
  }

  /** Why `session`'s token is not good, when it has expired: nobody is to take it for good. */
  private staleSessionError(session: Session | null): SupatypeError | null {
    if (session === null || !this.isAccessTokenExpired(session)) return null
    const message = "The access token has expired and has not been refreshed"
    return this.refreshFailure ?? new SupatypeError({ message, code: "SESSION_NOT_REFRESHED" })
  }

  async getUser(): Promise<{
    data: { user: User | null }
    error: SupatypeError | null
  }> {
    if (this.currentSession === null) {
      return { data: { user: null }, error: null }
    }
    const res = await this.send(`${this.url}/user`, {
      headers: {
        ...this.baseHeaders,
        Authorization: `Bearer ${this.currentSession.accessToken}`,
      },
    })
    if (!res.ok) {
      return { data: { user: null }, error: await this._parseError(res) }
    }
    return { data: { user: await this._readUser(res) }, error: null }
  }

  async refreshSession(): Promise<{
    data: { session: Session | null }
    error: SupatypeError | null
  }> {
    if (this.currentSession === null) {
      return { data: { session: null }, error: new SupatypeError({ message: "No active session" }) }
    }
    if (!this.currentSession.refreshToken?.trim()) {
      this._setSession(null)
      return { data: { session: null }, error: new SupatypeError({ message: "No refresh token" }) }
    }
    return this.refreshOnce()
  }

  /** Trade `spent`'s refresh token for a new session. The answer is about `spent` and no other. */
  private async exchangeRefreshToken(spent: Session): Promise<RefreshResult> {
    const carried = this.carriedProviderTokens()
    try {
      const res = await this.send(`${this.url}/token?grant_type=refresh_token`, {
        method: "POST",
        headers: this.baseHeaders,
        body: JSON.stringify({ refresh_token: spent.refreshToken }),
      })
      if (!res.ok) return await this.refreshRefused(spent, res)
      const answer = await this._parseAuthResponse(res, carried, spent)
      if (answer.data.session === null && this.holds(spent)) {
        return this.keepForLater(spent, new SupatypeError({ message: "The refresh answer carried no session" }), 0)
      }
      this.clearRefreshFailure()
      return answer
    } catch (err) {
      // No answer, or one that is not the auth server's: the session may be perfectly good.
      rethrowSetupFault(err)
      return this.keepForLater(spent, transportFailure(err), 0)
    }
  }

  /** An error answer to a refresh: the end of the session, or a reason to ask again later. */
  private async refreshRefused(spent: Session, res: Response): Promise<RefreshResult> {
    const body = await readJsonObject(res)
    const error = authErrorFromBody(body, res.status)
    if (!isDefiniteRefusal(res.status, body)) {
      return this.keepForLater(spent, error, retryAfterMs(res), longestWaitMs(res.status))
    }
    await this.discardSession(spent)
    return { data: { session: null }, error }
  }

  private async keepForLater(
    spent: Session,
    error: SupatypeError,
    atLeastMs: number,
    longestMs?: number,
  ): Promise<RefreshResult> {
    this.adoptIfNewer(await this.readStored())
    if (this.holds(spent)) {
      this.refreshFailure = error
      const wait = this.backoff.failed(atLeastMs, longestMs)
      if (this.autoRefreshToken) this.startRefreshTimer(wait)
    }
    return { data: { session: null }, error }
  }

  private clearRefreshFailure(): void {
    this.refreshFailure = null
    this.backoff.reset()
  }

  /** What the store holds now, which another tab may have written since this one last did. */
  private async readStored(): Promise<Stored> {
    if (!this.persistSession || this.storage === null) return "unreadable"
    try {
      const session = this.useCookies ? this.loadPersistedSession() : await this.loadPersistedSessionAsync()
      if (session !== null) return session
      return (await this.readStorageItem(this.storageKey)) === null ? "empty" : "unreadable"
    } catch {
      return "unreadable"
    }
  }

  /** The store held this session and now holds nothing: it was signed out, not merely unreadable. */
  private signedOutElsewhere(stored: Stored): boolean {
    return stored === "empty" && this.currentSession !== null && this.storedToken === this.currentSession.refreshToken
  }

  /** Forget the session here and leave the store, which is no longer ours to write, as it is. */
  private dropLocally(): void {
    this.displaced = true
    this._setSession(null)
  }

  /**
   * A tab of this origin that signs out takes this one with it at once. The window holds its
   * listeners for the life of the page, so this one holds the client weakly and removes itself
   * once the client is gone.
   */
  private followOtherTabs(): void {
    if (!this.persistSession || typeof window === "undefined" || typeof window.addEventListener !== "function") return
    if (typeof WeakRef === "undefined") return
    const client = new WeakRef(this)
    const listener = (event: StorageEvent): void => {
      const live = client.deref()
      if (live === undefined) window.removeEventListener("storage", listener)
      else live.onOtherTab(event)
    }
    window.addEventListener("storage", listener)
  }

  private onOtherTab(event: StorageEvent): void {
    if (event.storageArea !== this.storage || event.key !== this.storageKey || event.newValue !== null) return
    if (this.currentSession !== null && this.storedToken !== null) this.dropLocally()
  }

  /**
   * Take up a session another tab has stored since, when it is this user's and the newer one: its
   * refresh token has replaced ours. An older one, which slow storage can still hold, is left. One
   * for another user is never taken up: this tab keeps its own, and stops writing to the store for
   * as long as the store holds another user's.
   */
  private adoptIfNewer(stored: Stored): boolean {
    const held = this.currentSession
    if (held === null || typeof stored === "string") return false
    this.displaced = stored.user.id !== held.user.id
    if (this.displaced || stored.refreshToken === held.refreshToken) return false
    const storedExpiry = this.sessionExpiresAtMs(stored) ?? 0
    if (storedExpiry <= (this.sessionExpiresAtMs(held) ?? Infinity)) return false
    this._setSession(stored)
    return true
  }

  private holds(session: Session): boolean {
    return this.currentSession?.refreshToken === session.refreshToken
  }

  /**
   * Drop `spent`, whose refresh was refused. A newer session is left alone: one signed in here while
   * the refresh was in flight stays, one of this user's that another tab stored is taken up, and
   * another user's stays in the store while this tab signs out.
   */
  private async discardSession(spent: Session): Promise<void> {
    if (!this.holds(spent)) return
    const stored = await this.readStored()
    if (!this.holds(spent)) return
    if (typeof stored === "string") return this._setSession(null)
    this.displaced = stored.user.id !== spent.user.id
    if (this.displaced) this.dropLocally()
    else this._setSession(stored.refreshToken === spent.refreshToken ? null : stored)
  }

  /**
   * Store the answer to a refresh of `spent`, unless it was signed out or replaced meanwhile, here
   * or in another tab. Another user's stored session is not written over.
   */
  private async storeRefreshed(spent: Session, session: Session): Promise<void> {
    const stored = await this.readStored()
    if (!this.holds(spent)) return
    if (this.signedOutElsewhere(stored)) return this.dropLocally()
    if (typeof stored !== "string") this.displaced = stored.user.id !== session.user.id
    this._setSession(session)
  }

  async resetPasswordForEmail(
    email: string,
    options?: { redirectTo?: string | undefined } | undefined,
  ): Promise<{ data: Record<string, never>; error: SupatypeError | null }> {
    const res = await this.send(this.endpoint("/recover", options?.redirectTo).toString(), {
      method: "POST",
      headers: this.baseHeaders,
      body: JSON.stringify({ email }),
    })
    if (res.ok) return { data: {}, error: null }
    return { data: {}, error: await this._parseError(res) }
  }

  async updateUser(updates: {
    email?: string | undefined
    password?: string | undefined
    data?: Record<string, unknown> | undefined
  }): Promise<{ data: { user: User | null }; error: SupatypeError | null }> {
    if (this.currentSession === null) {
      return { data: { user: null }, error: new SupatypeError({ message: "Not authenticated" }) }
    }
    const res = await this.send(`${this.url}/user`, {
      method: "PUT",
      headers: {
        ...this.baseHeaders,
        Authorization: `Bearer ${this.currentSession.accessToken}`,
      },
      body: JSON.stringify(updates),
    })
    if (!res.ok) {
      return { data: { user: null }, error: await this._parseError(res) }
    }
    const user = await this._readUser(res)
    this.applyUpdatedUser(user)
    return { data: { user }, error: null }
  }

  /**
   * Put the server's updated user on the session, persist it, and tell listeners.
   *
   * The tokens are unchanged, so this neither reschedules the refresh nor emits `TOKEN_REFRESHED`;
   * without it the session kept the old email and metadata until the next refresh.
   */
  private applyUpdatedUser(user: User): void {
    if (this.currentSession === null) return
    const session: Session = { ...this.currentSession, user }
    this.currentSession = session
    this.syncPersistedSession(session)
    this._emitEvent("USER_UPDATED", session)
  }

  /**
   * Verify an OTP token received via email or phone.
   * Completes email confirmation, magic link, recovery, or phone OTP flows.
   */
  async verifyOtp(params: {
    token: string
    type: OtpType
    email?: string | undefined
    phone?: string | undefined
    tokenHash?: string | undefined
  }): Promise<{
    data: { session: Session | null; user: User | null }
    error: SupatypeError | null
  }> {
    const body: Record<string, unknown> = {
      type: params.type,
    }
    if (params.tokenHash !== undefined) {
      body["token_hash"] = params.tokenHash
    } else {
      body["token"] = params.token
      if (params.email !== undefined) body["email"] = params.email
      if (params.phone !== undefined) body["phone"] = params.phone
    }
    const res = await this.send(`${this.url}/verify`, {
      method: "POST",
      headers: this.baseHeaders,
      body: JSON.stringify(body),
    })
    return this.announceRecovery(await this._parseAuthResponse(res), params.type === "recovery")
  }

  /**
   * Sign in with an ID token from an external provider (e.g. Google One Tap).
   * Uses the token grant with id_token grant type.
   */
  async signInWithIdToken(credentials: {
    provider: "google" | "apple" | string
    token: string
    nonce?: string | undefined
  }): Promise<{
    data: { session: Session | null; user: User | null }
    error: SupatypeError | null
  }> {
    const body: Record<string, unknown> = {
      provider: credentials.provider,
      id_token: credentials.token,
    }
    if (credentials.nonce !== undefined) {
      body["nonce"] = credentials.nonce
    }
    const res = await this.send(`${this.url}/token?grant_type=id_token`, {
      method: "POST",
      headers: this.baseHeaders,
      body: JSON.stringify(body),
    })
    return this._parseAuthResponse(res)
  }

  /**
   * Resend an OTP or confirmation email/SMS.
   */
  async resend(params: {
    type: "signup" | "sms" | "phone_change" | "email_change"
    email?: string | undefined
    phone?: string | undefined
  }): Promise<{ data: { messageId?: string | undefined }; error: SupatypeError | null }> {
    const body: Record<string, unknown> = { type: params.type }
    if (params.email !== undefined) body["email"] = params.email
    if (params.phone !== undefined) body["phone"] = params.phone
    const res = await this.send(`${this.url}/resend`, {
      method: "POST",
      headers: this.baseHeaders,
      body: JSON.stringify(body),
    })
    if (res.ok) {
      const json = await readJsonObject(res)
      return {
        data: {
          ...(json["message_id"] !== undefined && { messageId: String(json["message_id"]) }),
        },
        error: null,
      }
    }
    return { data: {}, error: await this._parseError(res) }
  }

  // ─── MFA ──────────────────────────────────────────────────────────────────────

  /**
   * Multi-Factor Authentication namespace.
   * Provides methods for enrolling, challenging, and verifying MFA factors.
   */
  get mfa() {
    return {
      /**
       * Enroll a new MFA factor (TOTP or Phone).
       * Returns the factor ID and, for TOTP, the QR code and secret.
       */
      enroll: async (params: {
        factorType: "totp" | "phone"
        friendlyName?: string | undefined
        issuer?: string | undefined
        phone?: string | undefined
      }): Promise<{
        data: AuthMFAEnrollResponse | null
        error: SupatypeError | null
      }> => {
        if (this.currentSession === null) {
          return { data: null, error: new SupatypeError({ message: "Not authenticated" }) }
        }
        const body: Record<string, unknown> = {
          factor_type: params.factorType,
        }
        if (params.friendlyName !== undefined) body["friendly_name"] = params.friendlyName
        if (params.issuer !== undefined) body["issuer"] = params.issuer
        if (params.phone !== undefined) body["phone"] = params.phone
        const res = await this.send(`${this.url}/factors`, {
          method: "POST",
          headers: {
            ...this.baseHeaders,
            Authorization: `Bearer ${this.currentSession.accessToken}`,
          },
          body: JSON.stringify(body),
        })
        if (!res.ok) {
          return { data: null, error: await this._parseError(res) }
        }
        const json = await readJson(res, isJsonObject)
        const totp = json["totp"]
        const data: AuthMFAEnrollResponse = {
          id: String(json["id"] ?? ""),
          type: String(json["type"] ?? ""),
          friendlyName: String(json["friendly_name"] ?? ""),
          ...(isJsonObject(totp) && {
            totp: {
              qrCode: String(totp["qr_code"] ?? ""),
              secret: String(totp["secret"] ?? ""),
              uri: String(totp["uri"] ?? ""),
            },
          }),
          ...(json["phone"] !== undefined && { phone: String(json["phone"]) }),
        }
        return { data, error: null }
      },

      /**
       * Create a challenge for an enrolled MFA factor.
       * For TOTP, this simply creates a challenge ID. For Phone, it sends an SMS.
       */
      challenge: async (params: {
        factorId: string
        channel?: "sms" | "whatsapp" | undefined
      }): Promise<{
        data: AuthMFAChallengeResponse | null
        error: SupatypeError | null
      }> => {
        if (this.currentSession === null) {
          return { data: null, error: new SupatypeError({ message: "Not authenticated" }) }
        }
        const body: Record<string, unknown> = {}
        if (params.channel !== undefined) body["channel"] = params.channel
        const res = await this.send(
          `${this.url}/factors/${params.factorId}/challenge`,
          {
            method: "POST",
            headers: {
              ...this.baseHeaders,
              Authorization: `Bearer ${this.currentSession.accessToken}`,
            },
            body: JSON.stringify(body),
          },
        )
        if (!res.ok) {
          return { data: null, error: await this._parseError(res) }
        }
        const json = await readJson(res, isJsonObject)
        return {
          data: {
            id: String(json["id"] ?? ""),
            type: String(json["type"] ?? ""),
            expiresAt: Number(json["expires_at"] ?? 0),
          },
          error: null,
        }
      },

      /**
       * Verify an MFA challenge with a TOTP code or phone OTP.
       * On success, elevates the session to AAL2 and returns new tokens.
       */
      verify: async (params: {
        factorId: string
        challengeId: string
        code: string
      }): Promise<{
        data: { session: Session | null; user: User | null }
        error: SupatypeError | null
      }> => {
        if (this.currentSession === null) {
          return {
            data: { session: null, user: null },
            error: new SupatypeError({ message: "Not authenticated" }),
          }
        }
        const carried = this.carriedProviderTokens()
        const res = await this.send(
          `${this.url}/factors/${params.factorId}/verify`,
          {
            method: "POST",
            headers: {
              ...this.baseHeaders,
              Authorization: `Bearer ${this.currentSession.accessToken}`,
            },
            body: JSON.stringify({
              challenge_id: params.challengeId,
              code: params.code,
            }),
          },
        )
        const result = await this._parseAuthResponse(res, carried)
        if (result.data.session !== null) {
          this._emitEvent("MFA_CHALLENGE_VERIFIED", result.data.session)
        }
        return result
      },

      /**
       * Convenience method: create a challenge and immediately verify it.
       */
      challengeAndVerify: async (params: {
        factorId: string
        code: string
      }): Promise<{
        data: { session: Session | null; user: User | null }
        error: SupatypeError | null
      }> => {
        const challengeResult = await this.mfa.challenge({
          factorId: params.factorId,
        })
        if (challengeResult.error !== null || challengeResult.data === null) {
          return {
            data: { session: null, user: null },
            error: challengeResult.error,
          }
        }
        return this.mfa.verify({
          factorId: params.factorId,
          challengeId: challengeResult.data.id,
          code: params.code,
        })
      },

      /**
       * Unenroll (remove) an MFA factor. Requires AAL2 for verified factors.
       */
      unenroll: async (params: {
        factorId: string
      }): Promise<{
        data: { id: string } | null
        error: SupatypeError | null
      }> => {
        if (this.currentSession === null) {
          return { data: null, error: new SupatypeError({ message: "Not authenticated" }) }
        }
        const res = await this.send(
          `${this.url}/factors/${params.factorId}`,
          {
            method: "DELETE",
            headers: {
              ...this.baseHeaders,
              Authorization: `Bearer ${this.currentSession.accessToken}`,
            },
          },
        )
        if (!res.ok) {
          return { data: null, error: await this._parseError(res) }
        }
        const json = await readJson(res, isJsonObject)
        return { data: { id: String(json["id"] ?? "") }, error: null }
      },

      /**
       * List the user's enrolled MFA factors, categorized by type.
       */
      listFactors: async (): Promise<{
        data: AuthMFAListFactorsResponse | null
        error: SupatypeError | null
      }> => {
        const userResult = await this.getUser()
        if (userResult.error !== null || userResult.data.user === null) {
          return { data: null, error: userResult.error ?? new SupatypeError({ message: "Could not get user" }) }
        }
        const allFactors: Factor[] = userResult.data.user.factors ?? []
        const verifiedFactors = allFactors.filter((f) => f.status === "verified")
        return {
          data: {
            all: allFactors,
            totp: verifiedFactors.filter((f) => f.factorType === "totp"),
            phone: verifiedFactors.filter((f) => f.factorType === "phone"),
          },
          error: null,
        }
      },

      /**
       * Returns the current Authenticator Assurance Level (AAL) for the session.
       * aal1 = password/otp only; aal2 = MFA verified.
       */
      getAuthenticatorAssuranceLevel: async (): Promise<{
        data: {
          currentLevel: "aal1" | "aal2" | null
          nextLevel: "aal1" | "aal2" | null
          currentAuthenticationMethods: string[]
        } | null
        error: SupatypeError | null
      }> => {
        if (this.currentSession === null) {
          return { data: null, error: new SupatypeError({ message: "Not authenticated" }) }
        }
        // Decode the JWT payload to read the aal and amr claims
        const parts = this.currentSession.accessToken.split(".")
        if (parts.length !== 3) {
          return { data: null, error: new SupatypeError({ message: "Invalid access token format" }) }
        }
        const payload = decodeJwtPayload(parts[1]!)
        if (payload === null) {
          return { data: null, error: new SupatypeError({ message: "Failed to decode access token" }) }
        }
        const { currentLevel, methods } = assuranceClaims(payload)
        try {
          // Determine next level: if user has verified factors, next could be aal2
          const userResult = await this.getUser()
          const factors = userResult.data.user?.factors ?? []
          const hasVerifiedFactors = factors.some((f) => f.status === "verified")
          const nextLevel = hasVerifiedFactors ? "aal2" : "aal1"
          return { data: { currentLevel, nextLevel, currentAuthenticationMethods: methods }, error: null }
        } catch {
          return { data: null, error: new SupatypeError({ message: "Failed to decode access token" }) }
        }
      },
    }
  }

  onAuthStateChange(callback: AuthListener): {
    data: { subscription: { unsubscribe(): void } }
  } {
    const id = String(++this.listenerIdCounter)
    this.listeners.set(id, callback)
    // Emit current state immediately
    const event: AuthChangeEvent = this.currentSession !== null ? "SIGNED_IN" : "SIGNED_OUT"
    this.tell(callback, event, this.currentSession)
    return {
      data: {
        subscription: {
          unsubscribe: () => {
            this.listeners.delete(id)
          },
        },
      },
    }
  }

  // ─── Internal ────────────────────────────────────────────────────────────────

  /** Returns the current session's access token, or null when signed out. */
  get currentAccessToken(): string | null {
    return this.currentSession?.accessToken ?? null
  }

  private getBrowserStorage(): AuthStorage | null {
    if (typeof window === "undefined") return null
    try {
      return window.localStorage
    } catch {
      return null
    }
  }

  /**
   * Keep a value for the OAuth redirect to find on the way back (a new page load, so not memory).
   * A write that fails is ignored: same-process flows still have the in-memory copy.
   */
  private async writeFlowItem(suffix: string, value: string): Promise<void> {
    if (!this.persistSession || this.storage === null) return
    try {
      await this.storage.setItem(`${this.storageKey}${suffix}`, value)
    } catch {
      // Ignore storage write failures.
    }
  }

  private async readFlowItem(suffix: string): Promise<string | null> {
    if (this.storage === null) return null
    try {
      const stored = await this.storage.getItem(`${this.storageKey}${suffix}`)
      return stored !== null && stored !== "" ? stored : null
    } catch {
      return null
    }
  }

  private async removeFlowItem(suffix: string): Promise<void> {
    if (this.storage === null) return
    try {
      await this.storage.removeItem(`${this.storageKey}${suffix}`)
    } catch {
      // Ignore
    }
  }

  /** Read a flow value once: the redirect it was kept for has now arrived. */
  private async takeFlowItem(suffix: string): Promise<string | null> {
    const value = await this.readFlowItem(suffix)
    if (value !== null) await this.removeFlowItem(suffix)
    return value
  }

  /**
   * Start a PKCE flow: a fresh verifier, kept for the redirect, and the challenge parameters the
   * auth server takes with it (as `/authorize` query parameters or `/sso` body fields).
   */
  private async beginPkce(): Promise<{ code_challenge: string; code_challenge_method: string }> {
    const verifier = generateCodeVerifier()
    this.codeVerifier = verifier
    await this.writeFlowItem(VERIFIER_SUFFIX, verifier)
    return { code_challenge: createCodeChallengeS256(verifier), code_challenge_method: PKCE_METHOD_S256 }
  }

  private async readCodeVerifier(): Promise<string | null> {
    if (this.codeVerifier !== null) return this.codeVerifier
    this.codeVerifier = await this.readFlowItem(VERIFIER_SUFFIX)
    return this.codeVerifier
  }

  private async clearCodeVerifier(): Promise<void> {
    this.codeVerifier = null
    await this.removeFlowItem(VERIFIER_SUFFIX)
  }

  /** Decode JWT `exp` claim without verifying the signature. */
  private decodeJwtExp(accessToken: string): number | null {
    const parts = accessToken.split(".")
    if (parts.length < 2) return null
    const exp = decodeJwtPayload(parts[1]!)?.["exp"]
    return typeof exp === "number" ? exp : null
  }

  private async readStorageItem(key: string): Promise<string | null> {
    if (this.storage === null) return null
    return await this.storage.getItem(key)
  }

  private async loadPersistedSessionAsync(): Promise<Session | null> {
    const fromStorage = await this.readStorageItem(this.storageKey)
    if (fromStorage !== null) {
      const parsed = this.parsePersistedSession(fromStorage)
      if (parsed !== null) return parsed
    }
    return null
  }

  private loadPersistedSession(): Session | null {
    const raw = this.storage?.getItem(this.storageKey)
    const fromStorage =
      raw === null || raw === undefined
        ? null
        : typeof raw === "string"
          ? raw
          : null
    if (fromStorage !== null) {
      const parsed = this.parsePersistedSession(fromStorage)
      if (DEBUG_AUTH) {
        console.debug("[supatype:auth] loadPersistedSession localStorage", {
          found: true,
          parsed: parsed !== null,
        })
      }
      if (parsed !== null) return parsed
    }
    if (this.useCookies && typeof document !== "undefined") {
      const fromCookie = this.readCookie(this.cookieName)
      if (fromCookie !== null) {
        const parsed = this.parsePersistedSession(fromCookie)
        if (DEBUG_AUTH) {
          console.debug("[supatype:auth] loadPersistedSession cookie", {
            found: true,
            parsed: parsed !== null,
            cookieName: this.cookieName,
          })
        }
        if (parsed !== null) return parsed
      }
    }
    return null
  }

  private parsePersistedSession(raw: string): Session | null {
    try {
      return this.normalizePersistedSession(JSON.parse(raw))
    } catch {
      return null
    }
  }

  /** A stored session, written by this client (camelCase) or by a server-side helper (snake_case). */
  private normalizePersistedSession(raw: unknown): Session | null {
    if (!isJsonObject(raw)) return null
    const accessToken = eitherKey(raw, "accessToken", "access_token", isString)
    const user = raw["user"]
    if (accessToken === undefined || !isJsonObject(user)) return null
    const expiresAt = eitherKey(raw, "expiresAt", "expires_at", isNumber)
    return {
      accessToken,
      refreshToken: eitherKey(raw, "refreshToken", "refresh_token", isString) ?? "",
      tokenType: eitherKey(raw, "tokenType", "token_type", isString) ?? "bearer",
      expiresIn: eitherKey(raw, "expiresIn", "expires_in", isNumber) ?? 3600,
      ...providerTokens(
        eitherKey(raw, "providerToken", "provider_token", isString),
        eitherKey(raw, "providerRefreshToken", "provider_refresh_token", isString),
      ),
      user: this._parseUser(snakeCaseUser(user, accessToken)),
      ...(expiresAt !== undefined && { expiresAt }),
    }
  }

  private syncPersistedSession(session: Session | null): void {
    if (!this.persistSession || this.displaced) return
    void this.writePersistedSession(session)
  }

  private async writePersistedSession(session: Session | null): Promise<void> {
    const storage = this.storage
    if (session === null) {
      this.storedToken = null
      try {
        await storage?.removeItem(this.storageKey)
      } catch {
        // Ignore storage write failures.
      }
      if (this.useCookies) {
        this.writeCookie(this.cookieName, "", -1)
      }
      if (DEBUG_AUTH) {
        console.debug("[supatype:auth] cleared persisted session", {
          storageKey: this.storageKey,
          cookieName: this.cookieName,
        })
      }
      return
    }

    const json = JSON.stringify(session)
    // The provider's tokens stay out of the cookie: it rides on every request and is capped near 4KB.
    const cookiePayload = JSON.stringify({
      access_token: session.accessToken,
      refresh_token: session.refreshToken,
      token_type: session.tokenType,
      expires_in: session.expiresIn,
      ...(session.expiresAt !== undefined && { expires_at: session.expiresAt }),
      user: this.serializeUserForCookie(session.user),
    })
    try {
      await storage?.setItem(this.storageKey, json)
    } catch {
      // Ignore storage write failures.
    }
    if (this.useCookies) {
      this.writeCookie(this.cookieName, cookiePayload, session.expiresAt)
    }
    // After the cookie: a sign-in has resolved by the time the store is read back.
    await this.confirmStored(session.refreshToken)
    if (DEBUG_AUTH) {
      console.debug("[supatype:auth] persisted session", {
        userId: session.user.id,
        storageKey: this.storageKey,
        cookieName: this.cookieName,
        hasExpiresAt: session.expiresAt !== undefined,
      })
    }
  }

  private serializeUserForCookie(user: User): Record<string, unknown> {
    return {
      id: user.id,
      ...(user.email !== undefined && { email: user.email }),
      ...(user.phone !== undefined && { phone: user.phone }),
      ...(user.role !== undefined && { role: user.role }),
      app_metadata: user.appMetadata,
      user_metadata: user.userMetadata,
      created_at: user.createdAt,
      updated_at: user.updatedAt,
    }
  }

  private readCookie(name: string): string | null {
    if (typeof document === "undefined") return null
    const all = document.cookie ? document.cookie.split("; ") : []
    for (const item of all) {
      const idx = item.indexOf("=")
      if (idx <= 0) continue
      const key = item.slice(0, idx)
      if (key !== name) continue
      const value = item.slice(idx + 1)
      try {
        return decodeURIComponent(value)
      } catch {
        return value
      }
    }
    return null
  }

  private writeCookie(name: string, value: string, expiresAtSeconds?: number): void {
    if (typeof document === "undefined") return
    const secure = typeof window !== "undefined" && window.location.protocol === "https:"
    const attrs = [
      `Path=/`,
      "SameSite=Lax",
      ...(secure ? ["Secure"] : []),
    ]
    if (expiresAtSeconds !== undefined) {
      attrs.push(`Expires=${new Date(expiresAtSeconds * 1000).toUTCString()}`)
    } else if (value === "") {
      attrs.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT")
    }
    document.cookie = `${name}=${encodeURIComponent(value)}; ${attrs.join("; ")}`
  }

  _setSession(session: Session | null): void {
    const prev = this.currentSession
    this.currentSession = session
    if (prev?.refreshToken !== session?.refreshToken) this.clearRefreshFailure()
    this.syncPersistedSession(session)
    if (session !== null) {
      this.scheduleAutoRefresh()
    } else {
      this.stopRefreshTimer()
      this.storedToken = null
    }
    const event: AuthChangeEvent =
      session !== null
        ? prev !== null
          ? "TOKEN_REFRESHED"
          : "SIGNED_IN"
        : "SIGNED_OUT"
    this._emitEvent(event, session)
  }

  private _emitEvent(event: AuthChangeEvent, session: Session | null): void {
    for (const cb of this.listeners.values()) this.tell(cb, event, session)
  }

  private tell(listener: AuthListener, event: AuthChangeEvent, session: Session | null): void {
    const error = this.staleSessionError(session)
    if (error === null) listener(event, session)
    else listener(event, session, error)
  }

  /** Every refusal from the auth server goes through here, so none of them drops the code. */
  private async _parseError(res: Response): Promise<SupatypeError> {
    return authErrorFromBody(await readJsonObject(res), res.status)
  }

  /** The user a `/user` response describes. Throws on a body that is not a JSON object. */
  private async _readUser(res: Response): Promise<User> {
    return this._parseUser(await readJson(res, isJsonObject))
  }

  /**
   * Reads a token answer into the stored session. `carried` holds the provider's tokens from the
   * session this answer replaces: a refresh or an MFA step-up keeps the same sign-in, and the auth
   * server only hands the provider's tokens over on the first answer. `replaces` is the session a
   * refresh was sent for: the answer is dropped when that is no longer the one held.
   */
  private async _parseAuthResponse(
    res: Response,
    carried: Pick<Session, "providerToken" | "providerRefreshToken"> = {},
    replaces?: Session | undefined,
  ): Promise<{
    data: { session: Session | null; user: User | null }
    error: SupatypeError | null
  }> {
    if (!res.ok) {
      return { data: { session: null, user: null }, error: await this._parseError(res) }
    }
    const json = await readJson(res, isJsonObject)
    const accessToken = json["access_token"]
    // A sign-up still waiting for its email confirmation is answered with the bare user and no
    // tokens. That is not a session, so nothing is stored and no SIGNED_IN is emitted.
    if (typeof accessToken !== "string" || accessToken === "") {
      const bareUser = json["user"]
      return { data: { session: null, user: this._parseUser(isJsonObject(bareUser) ? bareUser : json) }, error: null }
    }
    const session = this.issuedSession(json, accessToken, carried)
    const { user } = session
    if (replaces === undefined) {
      // A sign-in: the latest one has the store.
      this.displaced = false
      this._setSession(session)
      return { data: { session, user }, error: null }
    }
    await this.storeRefreshed(replaces, session)
    const held = this.currentSession
    return { data: { session: held, user: held?.user ?? null }, error: null }
  }

  /** The session a token answer describes. */
  private issuedSession(
    json: Record<string, unknown>,
    accessToken: string,
    carried: Pick<Session, "providerToken" | "providerRefreshToken">,
  ): Session {
    const expiresIn = Number(json["expires_in"] ?? 3600)
    return {
      accessToken,
      tokenType: String(json["token_type"] ?? "bearer"),
      expiresIn,
      ...issuedExpiry(json["expires_at"], expiresIn),
      refreshToken: String(json["refresh_token"] ?? ""),
      ...carried,
      ...providerTokens(json["provider_token"], json["provider_refresh_token"]),
      user: this._parseUser(objectOrEmpty(json["user"])),
    }
  }

  /** The provider's tokens on the current session, to carry onto the session that replaces it. */
  private carriedProviderTokens(): Pick<Session, "providerToken" | "providerRefreshToken"> {
    const session = this.currentSession
    return session === null ? {} : providerTokens(session.providerToken, session.providerRefreshToken)
  }

  private _parseUser(raw: Record<string, unknown>): User {
    const user: User = {
      id: String(raw["id"] ?? ""),
      ...(raw["email"] !== undefined && { email: String(raw["email"]) }),
      ...(raw["phone"] !== undefined && { phone: String(raw["phone"]) }),
      ...(raw["role"] !== undefined && { role: String(raw["role"]) }),
      ...(raw["is_anonymous"] !== undefined && { isAnonymous: Boolean(raw["is_anonymous"]) }),
      appMetadata: objectOrEmpty(raw["app_metadata"]),
      userMetadata: objectOrEmpty(raw["user_metadata"]),
      createdAt: String(raw["created_at"] ?? ""),
      updatedAt: String(raw["updated_at"] ?? ""),
    }
    const identities = raw["identities"]
    if (Array.isArray(identities)) user.identities = identities.filter(isJsonObject).map(parseIdentity)
    const factors = raw["factors"]
    if (Array.isArray(factors)) user.factors = factors.filter(isJsonObject).map(parseFactor)
    return user
  }
}

function parseIdentity(i: Record<string, unknown>): UserIdentity {
  return {
    id: String(i["id"] ?? ""),
    userId: String(i["user_id"] ?? ""),
    identityData: objectOrEmpty(i["identity_data"]),
    identityId: String(i["identity_id"] ?? ""),
    provider: String(i["provider"] ?? ""),
    createdAt: String(i["created_at"] ?? ""),
    updatedAt: String(i["updated_at"] ?? ""),
    ...(i["last_sign_in_at"] !== undefined && { lastSignInAt: String(i["last_sign_in_at"]) }),
  }
}

/** A factor as the server lists it. A type or state it leaves out reads as `totp` / `unverified`. */
function parseFactor(f: Record<string, unknown>): Factor {
  const factorType = f["factor_type"]
  const status = f["status"]
  return {
    id: String(f["id"] ?? ""),
    factorType: isFactorType(factorType) ? factorType : "totp",
    status: isFactorStatus(status) ? status : "unverified",
    createdAt: String(f["created_at"] ?? ""),
    updatedAt: String(f["updated_at"] ?? ""),
    ...(f["friendly_name"] !== undefined && { friendlyName: String(f["friendly_name"]) }),
    ...(f["phone"] !== undefined && { phone: String(f["phone"]) }),
  }
}
