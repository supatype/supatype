/**
 * The shape of `supatype.config.ts`. Lives here so the CLI and the Cloud compile image read one
 * definition of what a project config may hold.
 */
import type { EmbedProvider } from "@supatype/types/lexical"
import type { RealtimeChannelMode } from "./schema-ast-v2.js"
import type { StudioRole } from "./studio-roles.js"
import type { PublicEnvDeclaration, AuthGroupSettings } from "@supatype/types"
import type { ComponentVersions } from "./components.js"
import type { AuthProvidersConfig } from "./auth-providers-config.js"
import type { AuthSsoConfig } from "./saml-config-validate.js"
import type { StudioConfig } from "./studio-auth-config.js"
import type { ServicesConfig, StorageS3Config } from "./platform-settings.js"
import type { McpConfig } from "./mcp-app-config.js"
import type { SchedulesConfig } from "./schedules-config.js"
import type { FunctionSettings } from "./function-settings.js"
import type { SiteRebuildTarget } from "./site-rebuild-config.js"
import type { IntegrationsConfig } from "./integrations-config.js"

export interface SupatypeProjectConfig {
  /**
   * Runtime stack for local dev and `supatype update`.
   * "docker" = self-host Compose stack (default). "native" = host binaries.
   * Falls back to `database.provider` when omitted (deprecated).
   */
  provider?: "native" | "docker"
  supatype?: {
    /**
     * Base directory for Supatype project assets (schema, functions, etc).
     * "." means the current working directory (default).
     */
    root?: string
  }
  project: {
    /** Project name: used for per-project state dirs and logging. */
    name: string
    /** Cloud project reference (set by `supatype link`). */
    ref?: string
  }
  database: {
    /**
     * Database backend.
     * "native" = supatype manages a native Postgres binary (downloaded from CDN).
     * "docker" = supatype runs supatype/postgres via Docker (includes all extensions).
     *
     * Omitted when `external` is set, there is no backend for Supatype to choose.
     */
    provider?: "native" | "docker"
    /**
     * Point the stack at a Postgres that already exists, instead of provisioning one.
     *
     * The presence of this block is the switch: with it, no `db` service is generated and every
     * service connects here. Deliberately not an overload of `connection`, which means something
     * narrower (a DSN for CLI commands) and would become the third setting meaning two things.
     *
     * **Self-host only.** On the cloud path the database is part of what is being provided, so the
     * block is rejected rather than ignored.
     */
    external?: {
      /**
       * Postgres URL for every service in the stack.
       *
       * The role in it owns the schema and runs migrations. PostgREST connects as `authenticator`
       * separately: see `supatype db check`, which reports what this database is missing.
       */
      url: string
      /**
       * Force realtime off.
       *
       * Realtime needs logical replication (`wal_level = logical`, a replication slot, and
       * `wal2json`), which a managed provider may not offer. Left unset, the stack probes for the
       * capability and records the answer, so this is only for overriding a probe that says yes when
       * you would rather it did not run.
       */
      realtime?: boolean
    }
    /**
     * Directory where Postgres stores its data files (provider=native).
     * Defaults to ~/.supatype/projects/{name}/data when omitted.
     */
    data_dir?: string
    /**
     * Port the native Postgres listens on (provider=native, default 5432). `SUPATYPE_DEV_DB_PORT`,
     * exported or in `.env`, wins over it, as it does for the Docker provider's Postgres.
     */
    port?: number
    /**
     * Docker image to use (provider=docker).
     * Defaults to the supatype/postgres release this CLI was tested with.
     * Override in supatype.local.config.ts for local builds.
     */
    image?: string
  }
  server: {
    /**
     * Server mode.
     * "dev"        = no TLS, permissive CORS, Vite HMR proxy
     * "standalone" = ACME TLS (Let's Encrypt)
     * "managed"    = cloud-managed, HMAC tenant verification
     */
    mode: "dev" | "standalone" | "managed"
    /** Port supatype-server listens on (default: NATIVE_SERVER_PORT, 18471). */
    port?: number
    /** Port PostgREST listens on in local dev (default: 3001). */
    postgrestPort?: number
    /**
     * Port realtime listens on in native dev (default: 4000). `SUPATYPE_REALTIME_PORT`, exported
     * or in `.env`, wins over it.
     */
    realtimePort?: number
    /**
     * Whether the server publishes the API URL and anon key at `/supatype-env.json` and
     * `/supatype-env.js`, which `supatype build` and a page's script tag read. Default: true. False
     * for an API-only project; rendered to the server as `SUPATYPE_PUBLIC_ENV=false`. The anon key
     * is public either way: every browser that loads the app holds it.
     */
    public_env?: boolean
    /** Domain for ACME TLS certificate (mode=standalone). */
    domain?: string
    /**
     * TLS for self-host HTTPS (Kong ACME / Let's Encrypt).
     * Requires `mode: "standalone"` and a non-empty `domain`.
     */
    tls?: {
      /** ACME contact email for Let's Encrypt (required to enable HTTPS). */
      email?: string
      /** "kong" (default) = Kong acme plugin; "none" = stay HTTP even with a domain. */
      provider?: "kong" | "none"
    }
  }
  /** The API as browsers reach it. */
  api?: {
    /**
     * Browser origins allowed to call the API outside dev mode, besides the site URL (`SITE_URL`).
     * Each is `scheme://host[:port]`; `"*"` allows every origin and is never a default.
     * `SUPATYPE_CORS_ALLOW_ORIGINS` in `.env` adds to this list. A list saved in Studio (the
     * Settings page's CORS tab) replaces both until it is reset. Dev mode allows every origin
     * whatever this says.
     */
    corsOrigins?: string[]
  }
  /** The static site Supatype serves. */
  site?: {
    /**
     * Origins whose pages may show the site in a frame, besides the site itself and Studio, which
     * always may. Each is `scheme://host[:port]`; `"*"` lets any page frame it and is never a default.
     * On Cloud the project's settings hold it, and Studio or the MCP can change it once an owner
     * unlocks it. Self-host renders it as `SUPATYPE_SITE_FRAME_ANCESTORS`, and that variable in `.env`
     * adds to it. Dev mode lets any page frame the site.
     */
    frameAncestors?: string[]
  }
  /**
   * Where the REST response cache and Kong's ACME certificates live.
   *
   * Both speak RESP, so this is a choice of server rather than of feature.
   */
  cache?: {
    /**
     * "pg_keyspace" (default) = the RESP keyspace inside the Postgres
     *                           container, so the stack runs one stateful
     *                           service instead of two.
     * "valkey"                = a Valkey sidecar container.
     *
     * pg_keyspace needs `shared_preload_libraries`, which is a property of the
     * Postgres this stack starts, so it is only available when Supatype
     * provisions the database. With `database.external` the default resolves
     * to Valkey, because there is no container to configure; asking for
     * pg_keyspace explicitly there is rejected rather than ignored.
     *
     * Set "valkey" to keep the sidecar. Nothing about the cache's behaviour
     * changes with the answer: both speak RESP and both hold the same keys.
     *
     * The keyspace requires a per-project password (SUPATYPE_KEYSPACE_PASSWORD
     * in .env) wherever the Postgres release can take one, KEYSPACE_AUTH_SINCE
     * (postgres-image.ts) or later (0.9.2 release test N-RB2). Native `supatype dev` serves it on 127.0.0.1
     * only, and only from an archive that can require the password; it uses
     * the Valkey sidecar otherwise, and always on Windows.
     */
    provider?: "valkey" | "pg_keyspace"
    /**
     * Extra key prefixes to persist when `provider` is "pg_keyspace".
     *
     * The keyspace is a cache: everything is ephemeral, living in shared
     * memory and not surviving a restart of the database. The exception is
     * Kong's ACME certificates, which are always kept. You do not have to
     * name them, and re-issuing them on every restart would meet Let's
     * Encrypt's rate limits.
     *
     * List a prefix here only for something you are storing yourself that
     * must outlive a restart. Each durable write goes through the WAL, which
     * is the cost being avoided everywhere else. Each entry is a prefix of the
     * key as stored (see `pg_keyspace.durability_overrides`).
     */
    durablePrefixes?: string[]
  }
  app: {
    /**
     * How the root path "/" is handled by supatype-server.
     * "none"   = 404
     * "static" = serve files from static_dir
     * "proxy"  = reverse-proxy to upstream
     */
    mode: "none" | "static" | "proxy"
    /** Directory to serve static files from (mode=static). */
    static_dir?: string
    /** Upstream URL to proxy to (mode=proxy). */
    upstream?: string
    /**
     * Vite dev server base URL for HMR (`/_vite/*`) when `server.mode` is dev.
     * Example: `http://127.0.0.1:5173`. Sets `SUPATYPE_VITE_DEV_URL` for supatype-server.
     * When omitted, dev still falls back to `SUPATYPE_APP_UPSTREAM` for non-proxy app modes.
     */
    vite_dev_url?: string
    /**
     * package.json script name for `supatype dev` to run when mode is proxy.
     * Default: `"start"`. Ignored for static/none modes.
     */
    start?: string
  }
  /**
   * Optional pins for engine, server, postgres, and deno.
   * Omitted = resolve latest from CDN at runtime (native) or use Docker :latest.
   * When set, native binaries cache under ~/.supatype/cache/{component}/{version}/
   * and Docker image tags are synced to `.env` on `supatype dev` / `supatype push`.
   * Use **`"local"`** with the matching **`overrides.*`** entry for contributor builds.
   */
  versions?: Partial<ComponentVersions>
  /**
   * Override component binaries with local build paths.
   * Intended for supatype contributors testing local changes.
   * Cannot be combined with a linked cloud project (`project.ref`, `.supatype/cloud.json`, or `.supatype/linked.json`; hard error in `resolveBinary`).
   */
  overrides?: {
    /** Path to local engine binary. */
    engine?: string
    /** Path to local supatype-server binary. */
    server?: string
    /** Path to a directory containing a local Postgres installation. */
    postgres_dir?: string
    /** Path to a local deno binary. */
    deno?: string
    /** Path to a local supatype-realtime binary (or node entry script). */
    realtime?: string
    /** Path to a local supatype-storage executable (or node entry script, e.g. packages/storage/dist/index.js). */
    storage?: string
    /** Path to the @supatype/studio package directory (starts Vite dev server). */
    studio?: string
    /** Path to a local PostgREST binary. */
    postgrest?: string
  }
  email?: {
    /**
     * Email delivery provider.
     * "console" = log to stdout (default for dev)
     * "smtp"    = SMTP (set `smtp` below and/or SUPATYPE_SMTP_* in `.env`)
     * "resend"  = Resend API (requires SUPATYPE_RESEND_API_KEY, SUPATYPE_RESEND_FROM)
     * "ses"     = AWS SES v2 (requires SUPATYPE_SES_FROM; the ambient AWS credentials, or ses_access_key_id and ses_secret_access_key, which Cloud requires)
     */
    provider: "console" | "smtp" | "resend" | "ses"
    /**
     * SMTP settings for provider=smtp (merged into process env as SUPATYPE_SMTP_*).
     * Omitted keys can still be set via `.env` / shell.
     */
    smtp?: {
      host?: string
      port?: number
      user?: string
      pass?: string
      admin_email?: string
      sender_name?: string
    }
    /** Resend API key (provider=resend, or set SUPATYPE_RESEND_API_KEY in `.env`). */
    resend_api_key?: string
    /** From address for Resend (provider=resend, or set SUPATYPE_RESEND_FROM in `.env`). */
    resend_from?: string
    /** From address for SES (provider=ses, or set SUPATYPE_SES_FROM in `.env`). */
    ses_from?: string
    /** The project's own SES access key, `env("NAME")` (or SUPATYPE_SES_ACCESS_KEY_ID in `.env`). Required on Cloud. */
    ses_access_key_id?: string
    /** `env("NAME")` (or SUPATYPE_SES_SECRET_ACCESS_KEY in `.env`). Required on Cloud. */
    ses_secret_access_key?: string
    /** The SES region, e.g. `eu-west-2` (or SUPATYPE_SES_REGION in `.env`). */
    ses_region?: string
    /**
     * When true, `supatype dev` enables the send-email HTTP hook pointing at this
     * server's POST `/internal/v0hooks/send-email` (signed delivery, dev-only secret).
     * Override `SUPATYPE_HOOK_SEND_EMAIL_*` in `.env` if needed.
     */
    send_email_hook?: boolean
    /**
     * Override hook target URL when `send_email_hook` is true (e.g. HTTPS tunnel or Edge URL).
     * Default: `http://127.0.0.1:<serverPort>/internal/v0hooks/send-email`.
     */
    send_email_hook_uri?: string
    /**
     * Standard Webhooks v1 secrets for the send-email hook (`v1,whsec_...`, pipe-separated for rotation).
     * Default in dev: a fixed local secret; override for team-shared dev or CI.
     */
    send_email_hook_secrets?: string
  }
  /**
   * The auth server's sign-in options. Email delivery itself is `email` above.
   *
   * `hooks`, `captcha`, `password`, `sessions`, `security`, `mfa`, `anonymous`, `phone` and
   * `rateLimits` are the shared auth settings from `@supatype/types`, the same shape Cloud takes. On
   * self-host they render as the `SUPATYPE_*` variables the server reads; a secret is `env("NAME")`,
   * and a value in `.env` wins over the config. `sso` is declared below, with the self-host-only URL.
   */
  auth?: Omit<AuthGroupSettings, "sso"> & {
    email?: {
      /**
       * Email-and-password sign-up and sign-in. Default true. `false` turns them off at the auth
       * server, with magic links and password recovery, for a project that signs in only with
       * OAuth or SAML.
       *
       * Rendered as `SUPATYPE_EXTERNAL_EMAIL_ENABLED` for `dev`, native `dev` and the self-host
       * compose file. A `SUPATYPE_EXTERNAL_EMAIL_ENABLED` in `.env` wins over this.
       */
      enabled?: boolean
      /**
       * Make a new email sign-up confirm the address before it can sign in, as Supabase's
       * `[auth.email] enable_confirmations`. When unset, a self-hosted (standalone) stack sends a
       * confirmation link and a dev stack, docker or native, confirms the sign-up at once.
       *
       * Rendered as `SUPATYPE_MAILER_AUTOCONFIRM` for `dev`, native `dev` and the self-host compose
       * file. A `SUPATYPE_MAILER_AUTOCONFIRM` you write into `.env` yourself wins over this.
       */
      enableConfirmations?: boolean
    }
    /**
     * OAuth providers, keyed by the name `signInWithOAuth({ provider })` takes:
     *
     * ```ts
     * auth: { providers: { github: { clientId: "Iv1.abc", secret: env("GITHUB_SECRET") } } }
     * ```
     *
     * Rendered as the `SUPATYPE_EXTERNAL_<PROVIDER>_*` variables the server reads, for `dev` and
     * for the self-host compose file. The redirect URI defaults to `<public API URL>/auth/v1/callback`;
     * register that URL with the provider. A `SUPATYPE_EXTERNAL_*` value in `.env` wins over this.
     */
    providers?: AuthProvidersConfig
    /**
     * Where emailed links and OAuth land when no `redirectTo` is given. On self-host it is the
     * fallback for `SITE_URL` in `.env`, which still wins; on Cloud it is pushed with `supatype push`.
     */
    siteUrl?: string
    /**
     * Which `redirectTo` values the server accepts, as globs. On self-host rendered as
     * `SUPATYPE_URI_ALLOW_LIST`, which a value in `.env` wins over.
     */
    redirectUrls?: string[]
    /** Turn new sign-ups off. On self-host a `DISABLE_SIGNUP` in `.env` wins over this. */
    disableSignup?: boolean
    /**
     * Single sign-on with enterprise identity providers. SAML is switched on here, once for every
     * identity provider; the providers themselves are registered at runtime with `supatype sso add`:
     *
     * ```ts
     * auth: { sso: { saml: { enabled: true } } }
     * ```
     *
     * Rendered as the `SUPATYPE_SAML_*` variables the server reads, for `dev` and for the self-host
     * compose file. The signing key is generated into `.env` as `SUPATYPE_SAML_PRIVATE_KEY` the first
     * time SAML is on, and is never in this file. A `SUPATYPE_SAML_*` value in `.env` wins over this.
     */
    sso?: AuthSsoConfig
  }
  storage?: {
    /**
     * Where native `supatype dev` keeps uploaded files. The Docker dev stack runs SeaweedFS either way,
     * and the self-host stack follows `production` below.
     * "local" = on this machine's disk.
     * "s3"    = your own S3 bucket (AWS or any S3-compatible store), named by S3_BUCKET in .env. Every
     *           Supatype bucket is a key prefix in it and the storage service serves every file. Set
     *           S3_REGION for AWS or S3_ENDPOINT for another store; with S3_ACCESS_KEY and
     *           S3_SECRET_KEY blank the AWS SDK finds credentials itself (an instance role, a profile).
     */
    provider: "local" | "s3"
    /** Local directory to store objects in (provider=local). */
    local_path?: string
    /**
     * Where the self-host stack keeps uploaded files, which init writes from its "Production
     * storage?" answer. Unset or "local": a SeaweedFS service in the stack. "s3": your own S3 bucket,
     * S3_BUCKET in the server's .env, with the storage service in single-bucket mode and no SeaweedFS;
     * `self-host compose up` stops when S3_BUCKET is blank. The Docker dev stack keeps SeaweedFS either way.
     */
    production?: "local" | "s3"
    /**
     * Where a Supatype Cloud project keeps its files when `production` is "s3": its own bucket,
     * its keys as `env("NAME")`. Sent by `supatype push` and `deploy` to a Cloud target (owners and
     * admins only), stored encrypted and write-only. Switching buckets does NOT move files already
     * stored: new files go to the new bucket, the old ones stay where they were. Self-host reads
     * its bucket from S3_* in .env and ignores this.
     */
    s3?: StorageS3Config
  }
  schema?: {
    /** Path (or glob) to the schema entry point. Defaults to "schema/index.ts". */
    path?: string
    /** Postgres schema name. Defaults to "public". */
    pg_schema?: string
    /**
     * Schemas the REST API exposes, in order (`PGRST_DB_SCHEMA`).
     *
     * Defaults to `pg_schema` plus the ones the stack needs for itself, `supatype` for Studio's
     * views, `graphql_public`, `auth`: so setting `pg_schema` alone does the sensible thing.
     *
     * It used to be a hardcoded literal, which meant choosing a non-`public` `pg_schema` gave you
     * a correct push and an API that answered `PGRST106` for everything: the engine had moved and
     * PostgREST had not been told. State this explicitly when you need a different set, an extra
     * schema of your own, or to stop exposing one.
     */
    api_schemas?: readonly string[]
  }
  /**
   * Drafts and preview links, for the models that declare `versions`.
   *
   * Project-wide rather than per model: a draft is a draft whichever model it belongs to, and a
   * reviewer granted sight of one is not granted it a table at a time.
   */
  publishing?: {
    /**
     * Studio roles that see every unpublished draft and its history, beyond the record's own
     * creator. Defaults to all three, `["admin", "developer", "editor"]`.
     *
     * The record's creator always sees their own drafts and is not listed here. Narrowing this is
     * the interesting case, and it has a trap: whoever may **update** a record may draft and publish
     * it, so a role that can edit but cannot see drafts will build its save on the live row and
     * discard a colleague's pending work. Take a role off this list only where it also cannot edit.
     *
     * An empty list narrows visibility to creators alone.
     *
     * `anon` is never on this list and cannot be put on it. A draft schema readable without
     * credentials would make publishing mean nothing.
     *
     * Studio can override this at runtime for a project that needs to change it without a push.
     * This is the reviewable default that lives in git.
     */
    draft_visibility?: readonly StudioRole[]
    /** Signed, expiring links that let someone without an account read a draft. */
    preview?: {
      /** Lifetime of a minted link when the request does not ask for one, in seconds. Default 900. */
      default_ttl?: number
      /** Ceiling for a link covering one record, in seconds. Default 604800, seven days. */
      max_record_ttl?: number
      /**
       * Ceiling for a link covering every draft in the project, in seconds. Default 86400, one day.
       *
       * Shorter than a record link on purpose: the blast radius is every unpublished draft there is,
       * so the window in which a leaked link is still worth anything should be smaller.
       */
      max_project_ttl?: number
      /**
       * Whether project-scoped links may be minted at all. Default true.
       *
       * Set false for a project where nothing should ever be shareable in bulk; record links keep
       * working. Minting one is already restricted to `admin` and `developer`, since nobody can
       * grant sight of drafts they cannot see themselves.
       */
      allow_project_scope?: boolean
    }
  }
  functions?: {
    /** Path to edge functions directory, relative to `supatype.root` when not absolute. */
    path?: string
    /**
     * **Public functions** allowed to see the service-role key, which reads and writes past every
     * access rule.
     *
     * Empty by default, and that default is the point: a function is a public endpoint anyone holding
     * the anon key can invoke, so an ambient admin credential made every one of them able to read the
     * whole database. Naming one here is a reviewable line in a diff; ambient privilege is not.
     *
     * **Model hooks are not listed here and do not need to be.** A hook is procedural: only the API
     * server calls it, around a write the caller was already permitted to make, and the gateway
     * refuses its route from outside, so there is no attacker to withhold it from, and the trust is
     * the same a trigger already has.
     */
    serviceRole?: readonly string[]
    /**
     * Per-function settings, by function name. `cors: { origins: [...] }` replaces the project's
     * `api.corsOrigins` for that function's path; `cors: "self"` hands CORS to the function's code.
     */
    settings?: Record<string, FunctionSettings>
  }
  output?: {
    /** Path for generated TypeScript types. */
    types?: string
    /** Path for generated client helpers. */
    client?: string
  }
  /**
   * App build configuration for `supatype deploy`.
   * Separate from `app` which controls how supatype-server serves at runtime.
   */
  build?: {
    /** Framework name. Auto-detected from package.json when omitted. */
    framework?: "nextjs" | "astro" | "vite" | "remix-spa" | "sveltekit" | "nuxt" | "static"
    /** Path to the app directory, relative to the project root. Defaults to cwd. */
    directory?: string
    /** Build command. Inferred from framework when omitted. */
    buildCommand?: string
    /**
     * Build output directory, relative to `directory` (not the project root): with `directory: "web"`,
     * write `"dist"`, not `"web/dist"`. Inferred from framework when omitted.
     */
    outputDirectory?: string
    /**
     * Serve index.html for a missing page, on Supatype Cloud and on a self-hosted stack alike. Default,
     * the same on both: on for a plain static site, Vite and Remix SPA; off for the other frameworks.
     */
    spa?: boolean
    /** Environment variables injected at build time. */
    env?: Record<string, string>
    /** Custom response headers for the deployed static site. */
    headers?: Record<string, string>
    /**
     * Public, non-secret values the site reads, set per environment: one string for every
     * environment, or a map of environment name to string. `supatype push` sends them to the
     * environment it targets, and the site reads them at page load from `/supatype-env.js` with
     * `publicEnv("NAME")`. `supatype build` and `deploy` also pass each under every framework's
     * prefix (`VITE_`, `NEXT_PUBLIC_`, ...). Every visitor can read them: a value that looks secret
     * is refused. A name set here shows read-only in Studio.
     */
    publicEnv?: PublicEnvDeclaration
    /**
     * Where a content change sends its rebuild request: your CI (a GitHub `repository_dispatch`) or a
     * URL that takes a signed webhook. Which models trigger it is each model's `site` option. The
     * secret is an `env("NAME")` reference; `supatype push` sends the name, never the value.
     */
    rebuild?: { target: SiteRebuildTarget }
  }
  /**
   * Persistent environment defaults for `resolveTarget()` when `--env` is omitted.
   * Ephemeral schema branches (Phase 22) use `.supatype/branch.json`, not this block.
   */
  environments?: {
    default?: string
    branchDefaults?: Record<string, string>
  }
  /**
   * Optional Postgres URL for CLI commands that talk to the DB (`push`, `migrate`, …).
   * When omitted, `DATABASE_URL` from the environment is used, then a local default DSN.
   */
  connection?: string
  /** Studio admin panel access (Gap Appendices task 47). */
  admin?: {
    /** JWT `app_metadata.role` values allowed to use Studio. Default: admin, supatype_admin */
    roles?: string[]
    /**
     * Where each model renders in your own front end, keyed by model name.
     *
     * Studio needs this for two things that look alike and are not: the live preview pane, which
     * streams unsaved keystrokes into an iframe, and a shared preview link, which points somebody
     * with no account at a saved draft. Both need the same answer to "what is the address of this
     * record", and neither can guess it.
     *
     * Without it there is no share link to give out. Studio says so rather than handing over the
     * bare code, because a credential with nowhere to open it reads as a bug.
     *
     * `urlPattern` names fields in braces and they are filled from the record in hand, so a post
     * previews at the address its current slug implies.
     *
     * **A path is enough when this deployment serves the app.** With `app.mode` set to `static` or
     * `proxy`, the app is served at `/` on the same origin as the API, and Studio resolves a path
     * against the origin it is loaded from. Writing the origin out again only risks it going stale:
     *
     * ```ts
     * admin: { livePreview: { Post: { urlPattern: "/preview/{slug}" } } }
     * ```
     *
     * With `app.mode: "none"` the app is somewhere else and no deployment fact can say where, so
     * give an absolute URL. `supatype push` refuses a path-only pattern in that mode rather than
     * letting it become a link that resolves to nothing.
     *
     * ```ts
     * admin: { livePreview: { Post: { urlPattern: "https://example.com/preview/{slug}" } } }
     * ```
     */
    livePreview?: Record<string, { url?: string; urlPattern?: string }>
    /**
     * How `{locale}` in a `livePreview` `urlPattern` is written into the address, once for the
     * whole site, as next-intl's `localePrefix` does:
     *
     * - `"always"` (the default): every language is written as its code, `/en/blog/x`, `/de/blog/x`.
     * - `"as-needed"`: the default language has no prefix, `/blog/x`, and the others do, `/de/blog/x`.
     * - A map from language code to the text written for it, for sites whose prefixes are not the
     *   codes: `{ en: "", de: "deutsch", pt: "pt-br" }`. A language left out is written as its code.
     *
     * An empty prefix leaves no gap: `/{locale}/blog/x` becomes `/blog/x`, not `//blog/x`.
     *
     * `urlPattern: "/{locale}/blog/{slug}"` previews each language at its own address. A model with a
     * field named `locale` still gets the language here: `{locale}` is never read from the record.
     */
    livePreviewLocalePrefix?: "always" | "as-needed" | Record<string, string>
    /**
     * Named runs of blocks an editor can insert from the block picker in one step. Declare them
     * with `definePattern` from `@supatype/types`, which checks each block's fields against the
     * field's block types:
     *
     * ```ts
     * admin: { patterns: [definePattern<Page["body"]>({ name: "landing", label: "Landing page", blocks: [...] })] }
     * ```
     *
     * `fields` lists the `"Model.field"` blocks fields a pattern is offered on; left out, it is
     * offered on every blocks field whose block types include all of the pattern's. Plain text in a
     * translated field fills the default language only and the others fall back; a map of language
     * to text is used as given. `supatype push` refuses a pattern naming a block type, a field or
     * a target that does not exist.
     */
    patterns?: Array<{
      name: string
      label: string
      description?: string
      fields?: string[]
      blocks: Array<{ type: string; data: Record<string, unknown> }>
    }>
    /**
     * How Studio's rich text editor handles images and embeds.
     *
     * `imageBucket` is the storage bucket an image put into a `RichText` field is uploaded to, and
     * the one its picker browses. It defaults to `images`, the bucket an image field uses when it
     * names none. Give a public bucket, or pass `resolveImage` to `<RichText>` on the page to
     * sign each image's address.
     *
     * `embeds` lists the sites an embed may come from: `youtube`, `vimeo`, `codesandbox`. It
     * defaults to all three. An empty list takes Embed out of the editor. Pass the same list as
     * `embedProviders` to `<RichText>` on the page, which prints any other embed as a plain link.
     *
     * `imageHosts` lists other sites an image may be linked from, such as `images.unsplash.com`.
     * Each adds a link box to the image dialog that takes an https address on one of them. It
     * defaults to none. `<RichText>` on the page takes `imageHosts` too and leaves out images from any
     * other site, uploaded ones included, so add your storage host to that list or pass `resolveImage`.
     *
     * ```ts
     * admin: { richText: { imageBucket: "media", embeds: ["youtube"], imageHosts: ["images.unsplash.com"] } }
     * ```
     */
    richText?: {
      imageBucket?: string
      embeds?: EmbedProvider[]
      imageHosts?: string[]
    }
  }
  /**
   * Studio's sign-in. Studio offers every OAuth provider the project has enabled; name some to
   * offer only those. Access still needs a Studio role, however somebody signs in:
   *
   * ```ts
   * studio: { auth: { providers: ["keycloak"] } }
   * ```
   */
  studio?: StudioConfig
  /**
   * Realtime channel access. A `Channel<>` declared in the schema is enforced at once, whatever this
   * says; this decides what happens to a topic no declaration matches:
   *
   * - `"open"` (the default when the key is absent): broadcast and presence work as they did, so an
   *   existing project is unchanged.
   * - `"declared"`: broadcast and presence on a topic no declaration matches are refused. Joining
   *   one to listen for row changes still works. `supatype init` writes this for a new project.
   *
   * Carried to the database by push, so Cloud and self-host need nothing else. The realtime
   * service's `REALTIME_CHANNELS=declared` can tighten it but never loosen it.
   *
   * `recheckSeconds` sets `REALTIME_CHANNEL_RECHECK_S`: how often every held channel is judged again.
   * Self-host renders both as the realtime service's defaults; a push to Cloud sets them on the
   * project's realtime pod.
   */
  realtime?: RealtimeConfig
  /**
   * Switch a service off: `services: { storage: false }` answers `/storage/v1` with 503,
   * `graphql: false` answers `/graphql/v1` with 501. Absent leaves it on. Self-host renders
   * `SUPATYPE_STORAGE_DISABLED` / `SUPATYPE_GRAPHQL_DISABLED` into the server; a push to Cloud sets
   * the same switch on the project's tenant config.
   */
  services?: ServicesConfig
  /**
   * The app MCP: `mcp: { app: { enabled: true, name: "Acme Tasks" } }` serves an MCP server at
   * `/mcp/v1` that the app's own signed-in users connect their agents to. Off unless `enabled` is
   * true. The models it exposes are chosen in the schema, each with an `mcp` block.
   */
  mcp?: McpConfig
  /**
   * Timed jobs: `schedules: { nightly: { function: "nightly-report", cron: "0 3 * * *" } }`. The
   * server keeps the clock and calls the edge function (a directory under the functions folder, the
   * one the app calls at `/functions/v1/<name>`) each time a job is due. A job is `every: "15m"` (whole seconds, at least a minute) or a five-field `cron`
   * read in UTC, with an optional `timeout` in milliseconds. A run missed while the server was down
   * is not made up, and a run is skipped while the previous one of the same job is still going.
   */
  schedules?: SchedulesConfig
  /** Where the integration definitions live: `integrations: { path: "./integrations" }` (the default). */
  integrations?: IntegrationsConfig
}


/** `realtime` in the project config. */
export interface RealtimeConfig {
  channels?: RealtimeChannelMode
  /** Seconds between re-checks of every held channel (`REALTIME_CHANNEL_RECHECK_S`), 1 to 86400. Default 300. */
  recheckSeconds?: number
}