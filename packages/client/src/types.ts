import type { TableRelationship } from "./select-types.js"
import type { CacheStatus } from "./query-cache.js"
import type { SupatypeError } from "./errors.js"

// ─── Auth types ───────────────────────────────────────────────────────────────

export interface UserIdentity {
  id: string
  userId: string
  identityData: Record<string, unknown>
  identityId: string
  provider: string
  createdAt: string
  updatedAt: string
  lastSignInAt?: string | undefined
}

export interface Factor {
  id: string
  friendlyName?: string | undefined
  factorType: "totp" | "phone" | "webauthn"
  status: "verified" | "unverified"
  createdAt: string
  updatedAt: string
  phone?: string | undefined
}

export interface User {
  id: string
  email?: string | undefined
  phone?: string | undefined
  role?: string | undefined
  isAnonymous?: boolean | undefined
  appMetadata: Record<string, unknown>
  userMetadata: Record<string, unknown>
  identities?: UserIdentity[] | undefined
  factors?: Factor[] | undefined
  createdAt: string
  updatedAt: string
}

export interface Session {
  accessToken: string
  tokenType: string
  expiresIn: number
  expiresAt?: number | undefined
  refreshToken: string
  /**
   * The OAuth provider's access token (Spotify's, GitHub's, ...) from the sign-in that made this
   * session. The auth server hands it over once and never stores it. The client keeps it on this
   * session through refreshes, but a sign-in on another device starts without it, so save it if the
   * app needs it there.
   */
  providerToken?: string | undefined
  /** The provider's refresh token, when the provider issued one. Handed over once, as `providerToken`. */
  providerRefreshToken?: string | undefined
  user: User
}

export type AuthChangeEvent =
  | "SIGNED_IN"
  | "SIGNED_OUT"
  | "TOKEN_REFRESHED"
  | "USER_UPDATED"
  | "PASSWORD_RECOVERY"
  | "MFA_CHALLENGE_VERIFIED"

/**
 * OAuth / magic-link redirect flow.
 * - `pkce`: authorize with code_challenge; app exchanges `?code=` via `exchangeCodeForSession`.
 * - `implicit`: tokens returned in the URL hash (`#access_token=…`).
 *
 * Web `signInWithOAuth` defaults to `implicit` for backward compatibility.
 * React Native helpers should pass `pkce` (recommended default for mobile).
 */
export type AuthFlowType = "pkce" | "implicit"

// ─── SAML single sign-on ────────────────────────────────────────────────────

/** How `signInWithSSO` starts and ends. */
export interface SignInWithSSOOptions {
  /** Where the browser lands once signed in; honoured on the site URL's host or the redirect allow list. */
  redirectTo?: string | undefined
  /** The CAPTCHA token, when the project requires one. */
  captchaToken?: string | undefined
  /** Return the identity provider's URL and leave the browser where it is. */
  skipBrowserRedirect?: boolean | undefined
  /**
   * Default: `pkce`, so the session comes back as a `?code=` only this browser can exchange, never
   * as tokens in the URL. `implicit` returns tokens in the fragment. (`signInWithOAuth` defaults to
   * `implicit`.) A sign-in the identity provider starts always comes back implicit, and the client
   * accepts it either way.
   */
  flowType?: AuthFlowType | undefined
  /**
   * Studio's own sign-in. The auth server then returns the browser to its Studio address and
   * ignores `redirectTo`, as `studio=1` does for `signInWithOAuth`. Apps leave this unset.
   */
  studio?: boolean | undefined
}

/** Sign in through the SAML identity provider registered for the user's email domain. */
export interface SignInWithSSODomain {
  /** The domain of the user's email address: `acme.com`. */
  domain: string
  providerId?: never
  options?: SignInWithSSOOptions | undefined
}

/** Sign in through one SAML identity provider, named by its ID. */
export interface SignInWithSSOProvider {
  /** The provider's UUID, as the admin API reports it. */
  providerId: string
  domain?: never
  options?: SignInWithSSOOptions | undefined
}

/** What `signInWithSSO` takes: an email domain or a provider's ID, never both. */
export type SignInWithSSOCredentials = SignInWithSSODomain | SignInWithSSOProvider

/** What `signInWithSSO` answers: the identity provider's URL, or why there is none. */
export interface SignInWithSSOResult {
  data: { url: string }
  error: SupatypeError | null
}

// ─── Passkey sign-in ─────────────────────────────────────────────────────────

/** What `signInWithPasskey` takes: nothing for discoverable sign-in, or an email for email-first. */
export interface SignInWithPasskeyOptions {
  /** Limits the authenticator prompt to this account's passkeys; omit for discoverable sign-in. */
  email?: string | undefined
}

// ─── MFA types ──────────────────────────────────────────────────────────────

export interface AuthMFAEnrollResponse {
  /** The MFA factor ID */
  id: string
  /** Factor type: totp, phone, or webauthn */
  type: string
  /** Friendly name for the factor */
  friendlyName: string
  /** TOTP-specific data (only present for totp factor type) */
  totp?: {
    /** QR code SVG string */
    qrCode: string
    /** TOTP secret */
    secret: string
    /** TOTP URI for manual entry */
    uri: string
  } | undefined
  /** Phone number (only present for phone factor type) */
  phone?: string | undefined
}

export interface AuthMFAChallengeResponse {
  /** The challenge ID */
  id: string
  /** Factor type */
  type: string
  /** Challenge expiry timestamp (Unix epoch seconds) */
  expiresAt: number
}

export interface AuthMFAVerifyResponse {
  /** Access token */
  accessToken: string
  tokenType: string
  expiresIn: number
  expiresAt?: number | undefined
  refreshToken: string
  user: User
}

export interface AuthMFAListFactorsResponse {
  /** All factors including unverified */
  all: Factor[]
  /** Only verified TOTP factors */
  totp: Factor[]
  /** Only verified phone factors */
  phone: Factor[]
}

export type OtpType =
  | "signup"
  | "magiclink"
  | "recovery"
  | "invite"
  | "email_change"
  | "sms"
  | "phone_change"
  | "email"

// ─── Error type ───────────────────────────────────────────────────────────────

/** The class every result error is; its fields are `SupatypeErrorFields`. */
export type { SupatypeError }

/** The fields a `SupatypeError` carries, as given to its constructor and as its JSON. */
export interface SupatypeErrorFields {
  message: string
  status?: number | undefined
  code?: string | undefined
  /**
   * The column a field validator refused, when the refusal came from one.
   *
   * Carried separately from `message` so a client does not parse prose to know which input to mark.
   * A validator's whole reason for existing over a `beforeChange` hook is that its refusal names a
   * field; losing that here would leave the message in a banner, which is what a hook already gives
   * you.
   */
  field?: string | undefined
  /**
   * What the server suggests doing instead, when it said. PostgREST passes a Postgres `HINT`
   * through, and the gateway adds one to an insert into a drafts model that is refused for asking
   * for its row back, naming `supatype.create_record` and `supatype.create_records`.
   */
  hint?: string | undefined
  /**
   * The detail line Postgres attached, when it gave one. A unique violation names its columns and
   * values here (`Key (slug)=(intro) already exists.`), which is how a caller learns which of the
   * values it sent collided without parsing the message.
   */
  details?: string | undefined
}

/** A sign-in refused in the redirect URL: the class, with the provider it was started with. */
export type { AuthRedirectError } from "./errors.js"

// ─── Query result ─────────────────────────────────────────────────────────────

/**
 * A column in the response that carries a read restriction.
 *
 * Postgres cannot omit a column, the result-set shape is fixed and identical for every row
 *- so a column you may not read comes back as `null`, indistinguishable on the wire from a
 * value that is genuinely null. This says which nulls are explicable by masking.
 *
 * Advisory. It describes the schema's restrictions, not a decision: what you can actually
 * read is enforced in the database, and ignoring or tampering with this changes nothing.
 */
export interface MaskedField {
  column: string
  /**
   * `identity`: the verdict is the same for every row in this response, so a `null` in the
   * column is explicable by masking for the whole result set.
   *
   * `row`: the rule reads the row, so only *some* nulls are masked values and the rest are
   * genuinely null. Deliberately not narrowed further: the header is computed before the
   * query runs, so claiming more would be a guess.
   */
  scope: "identity" | "row"
}

export interface QueryResult<TData> {
  data: TData | null
  error: SupatypeError | null
  count: number | null
  meta?: {
    cacheStatus?: CacheStatus | undefined
    /** Present only when the response named restricted columns. Absent means "not stated". */
    maskedFields?: MaskedField[] | undefined
  } | undefined
}

// ─── RPC result ──────────────────────────────────────────────────────────────

/**
 * Options for {@link SupatypeClient.rpc}.
 *
 * `schema` is not decoration. PostgREST resolves `/rpc/<name>` against the
 * **default profile**, which is the first schema on the exposed list, so a
 * function living anywhere else is unreachable without naming its schema. The
 * generated publishing functions live in `supatype` for exactly the reason they
 * are generated at all: they are the stack's, not the project's, and putting them
 * in the managed schema would collide with a model called `publish`.
 */
export interface RpcOptions {
  head?: boolean | undefined
  count?: "exact" | "planned" | "estimated" | undefined
  /** Postgres schema holding the function, sent as `Content-Profile`. */
  schema?: string | undefined
  /**
   * Retry this call on a transient failure (a dropped connection, a 5xx, a 429). Default: false.
   *
   * An RPC is a POST, and the client cannot tell a read from a write: a call that failed in flight
   * may already have run, and running it again could apply its writes twice. Set this for a
   * function that only reads, or whose writes are safe to repeat. A `head` call is always retried.
   */
  idempotent?: boolean | undefined
}

export interface RpcResult<TData> {
  data: TData | null
  error: SupatypeError | null
}

// ─── Database generic ─────────────────────────────────────────────────────────

export interface TableDef {
  Row: Record<string, unknown>
  /**
   * Columns the database fills (`gen_random_uuid()`, `now()`, sequences, etc.)
   * are optional here even when required on {@link TableDef.Row}.
   */
  Insert: Record<string, unknown>
  Update: Record<string, unknown>
  /**
   * The foreign keys this table holds, which an embedded select is resolved through. Generated for
   * every table; a hand-written definition without them can still select its own columns.
   */
  Relationships?: readonly TableRelationship[] | undefined
  /**
   * `true` on a model that keeps drafts, where `update` saves a new draft of each record and
   * `{ publish: true }` publishes it in the same call. Generated; absent on every other table. A
   * hand-written definition that leaves it unsaid is offered the option, and the client refuses it
   * at run time on a table it does not know keeps drafts.
   */
  Drafts?: boolean | undefined
}

/** What `update` takes beyond the changes, on a model that keeps drafts. */
export interface DraftUpdateOptions {
  /**
   * Publish each new draft in the same call, so the live rows change and the history records the
   * version that went live. Without it the live rows stay as they are until a version is published.
   */
  publish?: boolean | undefined
}

/**
 * The options `update` takes on `TDef`: {@link DraftUpdateOptions} on a model that keeps drafts, or
 * one whose definition does not say; nothing on a generated table that keeps none.
 */
export type UpdateOptions<TDef extends TableDef> =
  TDef extends { Drafts: true } ? DraftUpdateOptions
  : "Drafts" extends keyof TDef ? (TDef["Drafts"] extends false | undefined ? never : DraftUpdateOptions)
  : never

/**
 * Module augmentation anchors used by generated `supatype` types output.
 *
 * Example generated output:
 * declare module "@supatype/client" {
 *   interface SupatypeModels {
 *     post: { Row: PostRow; Insert: PostInsert; Update: PostUpdate }
 *   }
 * }
 */
export interface SupatypeModels {}
export interface SupatypeBuckets {}
export interface SupatypeChannels {}
/**
 * The topics the schema declares, keyed by the property `client.topics` reads them from. Filled by
 * `supatype generate`:
 *
 * ```ts
 * declare module "@supatype/client" {
 *   interface SupatypeTopics {
 *     orderEvents: { name: "order_events"; event: OrderEvent; groups: "fulfilment" | "email" }
 *   }
 * }
 * ```
 *
 * Empty until the project has generated, when `client.topics` takes any name and events are `unknown`.
 */
export interface SupatypeTopics {}
/**
 * The queues the schema declares, keyed by the property `client.queues` reads them from. Filled by
 * `supatype generate`:
 *
 * ```ts
 * declare module "@supatype/client" {
 *   interface SupatypeQueues {
 *     sendWelcome: { name: "send_welcome"; message: WelcomeMessage }
 *   }
 * }
 * ```
 *
 * Empty until the project has generated, when `client.queues` takes any name and messages are `unknown`.
 */
export interface SupatypeQueues {}
/**
 * The child relations each model may write together with a row, keyed by model table then relation
 * (`supatype generate` fills it from the schema's `children`). `supatype.nested(table)` reads its
 * child row types from it. Empty until the project has generated.
 */
export interface SupatypeChildren {}

/** What one `{param}` of a channel pattern holds: a number for an Integer parameter, else text. */
type TopicParam<TParams, TName extends string> =
  TParams extends { [K in TName]: number } ? `${number}` : string

/** A pattern with every `{param}` and a trailing `*` replaced by the text that can stand there. */
type TopicOfPattern<TPattern extends string, TParams> =
  TPattern extends `${infer Head}{${infer Name}}${infer Rest}`
    ? `${Head}${TopicParam<TParams, Name>}${TopicOfPattern<Rest, TParams>}`
    : TPattern extends `${infer Head}*`
      ? `${Head}${string}`
      : TPattern

/**
 * The topics a set of declared channels can name, as template literal types. `{ "lot:{id}": ... }`
 * gives `` `lot:${string}` ``, `"lobby:*"` gives `` `lobby:${string}` ``, and an Integer parameter
 * gives `` `${number}` `` in its place. Generated code fills {@link SupatypeChannels}; this takes the
 * declarations as an argument so it can be checked without augmenting that interface.
 */
export type DeclaredTopics<TChannels> = {
  [P in keyof TChannels & string]: TopicOfPattern<P, TChannels[P] extends { params: infer R } ? R : never>
}[keyof TChannels & string]

/** The topics the project's schema declares. `never` until `supatype generate` has run. */
export type DeclaredTopic = DeclaredTopics<SupatypeChannels>

/**
 * A channel name: a declared topic, which autocompletes, or any other string, which an `open`
 * realtime server still admits. The `string & {}` keeps the literal suggestions from collapsing
 * into plain `string`.
 */
export type ChannelName = DeclaredTopic | (string & {})
export interface SupatypeFunctions {}

/**
 * Insert payload for an augmented table name (from generated `supatype` output).
 *
 * For inserts from plain objects, prefer this over re-stating column unions.
 */
export type TableInsert<TTable extends keyof SupatypeModels & string> =
  [keyof SupatypeModels] extends [never]
    ? Record<string, unknown>
    : TTable extends keyof SupatypeModels
      ? SupatypeModels[TTable] extends { Insert: infer I }
        ? I
        : Record<string, unknown>
      : Record<string, unknown>

/**
 * Row type for an augmented table name (from generated `supatype` output).
 *
 * Reach for this rather than indexing the generated database type by hand. Only `TableInsert`
 * existed, so every consumer that wanted a row type wrote
 * `Database["public"]["Tables"]["post"]["Row"]` instead, including our own examples in 23 places.
 * That spelling names four internal structures to say one thing, and it breaks the moment any of
 * them is renamed.
 */
export type TableRow<TTable extends keyof SupatypeModels & string> =
  [keyof SupatypeModels] extends [never]
    ? Record<string, unknown>
    : TTable extends keyof SupatypeModels
      ? SupatypeModels[TTable] extends { Row: infer R }
        ? R
        : Record<string, unknown>
      : Record<string, unknown>

/** Update payload for an augmented table name (from generated `supatype` output). */
export type TableUpdate<TTable extends keyof SupatypeModels & string> =
  [keyof SupatypeModels] extends [never]
    ? Record<string, unknown>
    : TTable extends keyof SupatypeModels
      ? SupatypeModels[TTable] extends { Update: infer U }
        ? U
        : Record<string, unknown>
      : Record<string, unknown>

type ModelDefFromAugmented<T> =
  T extends TableDef
    ? T
    : T extends Record<string, unknown>
      ? { Row: T; Insert: Partial<T>; Update: Partial<T> }
      : TableDef

export type AugmentedTables =
  [keyof SupatypeModels] extends [never]
    ? Record<string, TableDef>
    : {
        [K in keyof SupatypeModels & string]: ModelDefFromAugmented<SupatypeModels[K]>
      }

export type AugmentedFunctions =
  [keyof SupatypeFunctions] extends [never]
    ? Record<string, FunctionDef>
    : {
        [K in keyof SupatypeFunctions & string]:
          SupatypeFunctions[K] extends FunctionDef ? SupatypeFunctions[K] : FunctionDef
      }

export interface AugmentedDatabase {
  public: {
    Tables: AugmentedTables
    Functions?: AugmentedFunctions | undefined
  }
}

/**
 * Describes the shape of a Postgres function for typed `.rpc()` calls.
 * Generated by the Supatype engine from detected Postgres functions.
 */
export interface FunctionDef {
  Args: Record<string, unknown>
  Returns: unknown
}

export interface AnyDatabase {
  public: {
    Tables: Record<string, TableDef>
    Functions?: Record<string, FunctionDef> | undefined
  }
}

// ─── Client config ────────────────────────────────────────────────────────────

/** Sync or async key-value store for auth session persistence (e.g. AsyncStorage in React Native). */
export interface AuthStorage {
  getItem(key: string): string | null | Promise<string | null>
  setItem(key: string, value: string): void | Promise<void>
  removeItem(key: string): void | Promise<void>
}

/**
 * The schema holding one draft view per versioned model, selected by `Accept-Profile`.
 *
 * Stated here as well as in the CLI (`project-config.ts`, which puts it on `PGRST_DB_SCHEMA`) and
 * the engine (which creates the views), because the SDK ships standalone and depending on a
 * workspace package for one identifier would be a worse trade than three call sites naming it.
 * Changing it means changing all three, the same as `api` for the field-masking views.
 */
export const DRAFT_SCHEMA = "draft"

/**
 * The schema holding the generated publishing functions: `create_record`, `create_draft`, `publish`
 * and the rest. PostgREST resolves `/rpc/<name>` against the default profile, so every call to one
 * names this schema with `Content-Profile`.
 */
export const PUBLISHING_SCHEMA = "supatype"

export interface SelectQueryOptions {
  count?: "exact" | "planned" | "estimated" | undefined
  head?: boolean | undefined
  /**
   * PostgREST schema to read from, sent as `Accept-Profile`.
   *
   * Set by `.draft()` rather than by hand: the point of a profile here is that a draft has the same
   * table name and the same row type as what it is a draft of, so the only thing that changes
   * between reading live content and reading the pending edit is which schema answers.
   */
  profile?: string | undefined
}

export interface SupatypeClientConfig {
  /**
   * Base URL of the Supatype gateway (e.g. http://localhost:18473). Left out, or empty as a bundler
   * leaves an unset name, it is read from `window.__SUPATYPE_ENV__` (set by
   * `<script src="/supatype-env.js">`) when the first request is made. It is never guessed from the
   * page's own address: with neither, that request throws `MissingClientValuesError`.
   */
  url?: string | undefined
  /**
   * Anon JWT key. Left out, or empty, it is read from `window.__SUPATYPE_ENV__` when the first
   * request is made; with neither, that request throws `MissingClientValuesError` naming the
   * variables to set. `createClient` itself never throws for either.
   */
  anonKey?: string | undefined
  /**
   * Service role key: bypasses row-level security.
   * Only set this in trusted server-side or developer-tool contexts.
   * Never expose to end-user clients.
   */
  serviceRoleKey?: string | undefined
  auth?: {
    /** Persist session across page reloads (browser only). Default: true */
    persistSession?: boolean | undefined
    /**
     * Refresh the access token on a timer shortly before it expires, and at once when the client
     * starts with an expired one. Default: true. Off, a refresh happens only when a request finds
     * the token expired: what a client built for one server request wants (`@supatype/ssr`).
     */
    autoRefreshToken?: boolean | undefined
    /**
     * Refresh an expired access token when a request or `auth.getSession()` finds it. Default: true.
     * Off, the expired token is sent as it is and the server refuses it, and the session is left as it
     * was. For a client whose refreshed session could not be stored anywhere: a refresh spends the
     * refresh token, so whoever holds it (the browser, for `@supatype/ssr` in a Server Component)
     * would be refused on its own next refresh. `auth.refreshSession()` still refreshes when called.
     */
    refreshExpiredToken?: boolean | undefined
    /** localStorage key to use for session storage. Default: "supatype.auth.session" */
    storageKey?: string | undefined
    /**
     * Cookie prefix used for browser-written auth cookie.
     * `@supatype/ssr` reads `<prefix>-auth-token` (and `<prefix>-*-auth-token` forms).
     * Default: `"st"`.
     */
    cookiePrefix?: string | undefined
    /**
     * Custom session store. When set, replaces browser localStorage/cookie persistence.
     * React Native: pass an AsyncStorage or expo-secure-store adapter.
     */
    storage?: AuthStorage | undefined
    /**
     * Finish a sign-in the auth server has just redirected back with (OAuth, magic link, recovery
     * link): tokens in the URL fragment or a PKCE `code` in the query become the session, `SIGNED_IN`
     * is emitted, and the parameters are removed from the address bar. Browser only. Default: true,
     * as supabase-js's option of the same name. `auth.initialize()` reports a refusal in the URL.
     */
    detectSessionInUrl?: boolean | undefined
  } | undefined
  /**
   * Retry a transient failure (a dropped connection, a 5xx, a 429). Default: true.
   *
   * Only reads are retried: GET and HEAD requests (table selects, storage downloads, `getUser`), and
   * the few reads sent as POST (storage `list`, signed URLs). Every other request is sent once,
   * whatever this says: a write that failed in flight may still have been applied, and sending it
   * again could apply it twice. `rpc`, `graphql` and `functions.invoke` take `idempotent: true` per
   * call to opt in.
   */
  retry?: boolean | undefined
  /**
   * Request timeout in milliseconds. Default: 30000 (30 seconds).
   *
   * Applies to every HTTP request the client makes: tables, `rpc`, `graphql`, `functions`, auth and
   * storage, uploads included, so raise it for large uploads on slow links. The realtime socket is
   * not an HTTP request and is not covered.
   */
  timeout?: number | undefined
  /**
   * In-memory GET query cache. When omitted, a shared default cache is used.
   */
  queryCache?: import("./query-cache.js").QueryCache | undefined
  /**
   * Pre-load a session at construction time (SSR use case).
   * Used by `@supatype/ssr` to inject a cookie-parsed session into the client
   * before any requests are made.
   */
  initialSession?: Session | undefined
  /**
   * A preview link's code, used as this client's whole credential.
   *
   * Set it on a client built to serve one preview request. The code names a link the project can
   * revoke, and the client exchanges it for a token that lives about a minute. That token carries
   * no subject, so the bearer is nobody in particular: the database's own policy decides what they
   * may read, and there is no admin key anywhere on the path.
   *
   * **It wins over a signed-in session, deliberately.** A preview route is opened by whoever was
   * sent the link, and some of them will already be logged in as someone with no access to the
   * draft. Falling back to that session would show them "not found" and send them to ask why the
   * post had been deleted.
   *
   * Refused alongside `serviceRoleKey`: a route that has both is a route sending admin credentials
   * down a path meant for strangers, which is the mistake this feature exists to remove.
   */
  previewCode?: string | undefined
  /**
   * Extra headers merged into every request (e.g. Studio `X-Supatype-Environment`). A function is
   * read on every request, for a header that changes for the life of the client.
   */
  headers?: Record<string, string> | (() => Record<string, string>) | undefined
}
