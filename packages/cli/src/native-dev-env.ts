/**
 * What the native Postgres install decides about the services `supatype dev` starts beside it.
 *
 * Kept out of the dev action so the decisions are testable. Each one is asked of the install's
 * filesystem (see `postgres-ctl.ts`), and a wiring line dropped from a 600-line action would
 * otherwise go unnoticed: the server would forward `/graphql/v1` to a PostgREST that cannot answer
 * it, or PostgREST would be pointed at the wrong schemas for the tier the push will use.
 */

import { devApiKeys, type DevApiKeys } from "./dev-api-keys.js"
import { readEnvFile, upsertEnvFile } from "./env-file.js"
import { fieldMaskingTierFromProject } from "./field-masking-tier.js"
import { splitPassword } from "./host-database.js"
import { configEmailEnabled, configMailerAutoconfirm, EMAIL_ENABLED_ENV, MAILER_AUTOCONFIRM_ENV } from "./mailer-autoconfirm.js"
import { mailerProviderEnv, mailerUrlPathsEnv, withoutBlankMailerOverrides, type MailerEnvironment } from "./mailer-env.js"
import { projectHasVersionedModels } from "./model-versioning.js"
import { projectHasTopics } from "./project-topics.js"
import { nativeRolesSql } from "./native-roles-sql.js"
import { nativeGraphqlServerEnv, nativeMaskLibraryPresent } from "./postgres-ctl.js"
import { DENO_PORT_ENV, postgrestSchemaEnv, type SupatypeProjectConfig } from "./project-config.js"
import { devServiceRoleKeyPath, writeServiceRoleKeyFileUntilExit } from "./service-role-key-file.js"
import { KEYSPACE_PASSWORD_ENV } from "./local-secrets.js"
import { KEYSPACE_PASSWORD_FILE_ENV } from "./keyspace-password-file.js"
import type { RespCredentials, ValkeySidecarResult } from "./valkey-sidecar.js"

/** The user a Valkey has before ACLs are configured, and the one `requirepass` gives a password to. */
const DEFAULT_VALKEY_USERNAME = "default"

/** Where native dev's REST cache is: the server's RESP address, and its login when it needs one. */
export interface NativeCache {
  sidecar: ValkeySidecarResult
  /** The keyspace's credential when native Postgres serves the cache; null for Valkey. */
  login: RespCredentials | null
}

/**
 * The keyspace login in supatype-server's environment, laid over the .env layer (0.9.2 release
 * test, N-RB2): the credential when native Postgres serves the keyspace. Beside this run's own
 * Valkey sidecar, which has no password, the password is blanked, since one .env holds for a
 * Docker phase of the project would have the server's AUTH refused. The server reads only the
 * SUPATYPE_KEYSPACE_* spellings, so nothing else needs blanking. A Valkey that
 * SUPATYPE_VALKEY_ADDR names is the developer's: its password is SUPATYPE_VALKEY_PASSWORD, handed
 * to the server as the keyspace password, and blank without one, since the password `init` wrote
 * to .env belongs to the project's own keyspace and the named Valkey answers it WRONGPASS (FF-33).
 *
 * SUPATYPE_KEYSPACE_PASSWORD_FILE is blanked in both cases (R2-S16): with the keyspace, native dev
 * read the password from that file already, and the server refuses to start given both; beside the
 * sidecar, it would send a password the sidecar does not have.
 */
export function nativeKeyspaceServerEnv(cache: NativeCache, env: Record<string, string | undefined> = {}): Record<string, string> {
  if (cache.login !== null) {
    return {
      SUPATYPE_KEYSPACE_USERNAME: cache.login.username,
      [KEYSPACE_PASSWORD_ENV]: cache.login.password,
      [KEYSPACE_PASSWORD_FILE_ENV]: "",
    }
  }
  if (cache.sidecar.started) return { [KEYSPACE_PASSWORD_ENV]: "", [KEYSPACE_PASSWORD_FILE_ENV]: "" }
  return cache.sidecar.addr === "" ? {} : namedValkeyLogin(env)
}

/**
 * The login for a Valkey SUPATYPE_VALKEY_ADDR names: the developer's own, so SUPATYPE_VALKEY_PASSWORD
 * (and SUPATYPE_VALKEY_USERNAME) from the shell or .env, never the keyspace's. init writes a keyspace
 * password into every .env, and handing it on made a Valkey with no password refuse the server with
 * WRONGPASS (owner, 2026-11-15).
 *
 * A password with no user is the `default` user's: a Valkey started with `requirepass` has no other.
 * Left blank the server logs in as `supatype`, its own keyspace user, which that Valkey does not
 * know, and answers WRONGPASS all the same (Y19, 2026-11-23 run).
 */
function namedValkeyLogin(env: Record<string, string | undefined>): Record<string, string> {
  const password = env["SUPATYPE_VALKEY_PASSWORD"]?.trim() ?? ""
  const username = env["SUPATYPE_VALKEY_USERNAME"]?.trim() || DEFAULT_VALKEY_USERNAME
  return {
    ...(password !== "" && { SUPATYPE_KEYSPACE_USERNAME: username }),
    [KEYSPACE_PASSWORD_ENV]: password,
    [KEYSPACE_PASSWORD_FILE_ENV]: "",
  }
}

/** Inputs to the outer layer of supatype-server's environment on the native path. */
export interface NativeServerCoreInput {
  mode: string
  /** Empty when no keyspace or Valkey sidecar is reachable. */
  valkeyAddr: string
  projectRef: string
  manifestPath: string
  adminConfigPath: string
  postgrestPort: string
  pgBinDir: string | null
  /** The project database on this machine, which is where the native server reaches it too. */
  databaseUrl: string
}

/**
 * What every Deno the CLI or compose starts is given: no colour. Deno colours the text of an error,
 * a missing module's location among it, whether or not it writes to a terminal, and a function's
 * error reaches its caller as JSON. The routers still strip escape codes, for a Deno started some
 * other way. The compose worker's template says the same in YAML (self-host-compose.ts).
 */
export const DENO_ENV = { NO_COLOR: "1" } as const

/** What the server, and the Deno it starts, need from this CLI's environment by exact name. */
const SERVER_INHERITED_NAMES = new Set([
  "PATH", "PATHEXT", "HOME", "USER", "USERNAME", "LOGNAME", "TMPDIR", "TEMP", "TMP", "TZ", "LANG",
  "LC_ALL", "LC_CTYPE", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "NO_COLOR",
  // Windows: the profile and cache directories, and what its networking and process APIs read.
  "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "COMSPEC",
  "PROGRAMDATA", "HOMEDRIVE", "HOMEPATH",
  // Outbound HTTP (OAuth, SMTP over TLS, npm: imports) through a proxy or a private CA.
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "NPM_CONFIG_REGISTRY", "SSL_CERT_FILE", "SSL_CERT_DIR",
])

/**
 * By prefix: the server's own settings (a SUPATYPE_* set in the shell still applies), Deno's, and the
 * AWS SDK's default chain, which signs SES mail when the mailer is SES.
 */
const SERVER_INHERITED_PREFIXES = ["SUPATYPE_", "DENO_", "AWS_"]

/**
 * Whether native supatype-server starts with `name` from this CLI's environment (e2e 2026-11-21,
 * RB-2). It used to get the whole shell, and passed it on to the Deno worker, so a token in the
 * developer's shell was a `Deno.env.get` away for any function. What the server is told explicitly
 * is unaffected. Case-insensitive, as Windows names `PATH` `Path`.
 */
export function nativeServerInheritsEnv(name: string): boolean {
  const upper = name.toUpperCase()
  return SERVER_INHERITED_NAMES.has(upper) || SERVER_INHERITED_PREFIXES.some((prefix) => upper.startsWith(prefix))
}

/**
 * supatype-server's outer layer: mode, cache, manifest paths, PostgREST and GraphQL, and the
 * database as this machine reaches it, without its password, for Studio's connection strings. The
 * server passes its environment to the Deno child that runs functions, so {@link DENO_ENV} too.
 */
export function nativeServerCoreEnv(input: NativeServerCoreInput): Record<string, string> {
  return {
    ...DENO_ENV,
    SUPATYPE_MODE: input.mode,
    ...(input.valkeyAddr ? { SUPATYPE_VALKEY_ADDR: input.valkeyAddr } : {}),
    SUPATYPE_MANAGED_PROJECT_REF: input.projectRef,
    SUPATYPE_MANIFEST_PATH: input.manifestPath,
    SUPATYPE_ADMIN_CONFIG_PATH: input.adminConfigPath,
    SUPATYPE_POSTGREST_URL: `http://127.0.0.1:${input.postgrestPort}`,
    SUPATYPE_DB_PUBLIC_URL: splitPassword(input.databaseUrl).dsn,
    // A clear 501 on /graphql/v1 rather than "function not found" from PostgREST.
    ...nativeGraphqlServerEnv(input.pgBinDir),
    // Natively the server runs in a terminal; this prints each function's console.log there.
    SUPATYPE_FUNCTIONS_LOG_TO_STDOUT: "true",
  }
}

/**
 * The schema half of PostgREST's environment on the native path.
 *
 * The installed archive decides the tier: one downloaded before the masking library was bundled
 * has no extension, so its field rules are enforced by views instead. A versioned model adds the
 * generated `draft` schema, or `.draft()` would answer PGRST106 against a stack that had migrated
 * the views into place.
 */
export function nativePostgrestSchemaEnv(
  cwd: string,
  config: SupatypeProjectConfig,
  pgBinDir: string | null,
): ReturnType<typeof postgrestSchemaEnv> {
  return postgrestSchemaEnv(config, {
    tier: fieldMaskingTierFromProject(cwd, config, nativeMaskLibraryPresent(pgBinDir)),
    drafts: projectHasVersionedModels(cwd, config),
    topics: projectHasTopics(cwd, config),
  })
}

/** The roles script for a new native database, with the mask extension only when the install has it. */
export function nativeDevRolesSql(pgBinDir: string | null): string {
  return nativeRolesSql(nativeMaskLibraryPresent(pgBinDir))
}

/** The send-email hook's signing secret in native dev, in the server's symmetric format. Override via .env. */
const LOCAL_SEND_EMAIL_HOOK_SECRETS = "v1,whsec_abcdefghijklmnopqrstuvwxyz01234567"

/** `email.send_email_hook` as the server's hook settings, aimed at this server unless the config names a target. */
function nativeSendEmailHookEnv(email: SupatypeProjectConfig["email"], serverPort: string): Record<string, string> {
  if (email?.send_email_hook !== true) return {}
  return {
    SUPATYPE_HOOK_SEND_EMAIL_ENABLED: "true",
    SUPATYPE_HOOK_SEND_EMAIL_URI:
      email.send_email_hook_uri?.trim() || `http://127.0.0.1:${serverPort}/internal/v0hooks/send-email`,
    SUPATYPE_HOOK_SEND_EMAIL_SECRETS: email.send_email_hook_secrets?.trim() || LOCAL_SEND_EMAIL_HOOK_SECRETS,
  }
}

/**
 * The auth server's external URL and mailer on the native path, where the server is the gateway
 * and the auth routes sit under `/auth/v1`. The verify paths are what make emailed links land
 * there: without them the server's default `/verify` resolved to the origin's root, a 404.
 */
export function nativeAuthMailerEnv(
  email: SupatypeProjectConfig["email"],
  serverPort: string,
  environment?: MailerEnvironment,
): Record<string, string> {
  return {
    SUPATYPE_API_EXTERNAL_URL: `http://localhost:${serverPort}/auth/v1`,
    ...mailerUrlPathsEnv(),
    ...mailerProviderEnv(email, environment),
    ...nativeSendEmailHookEnv(email, serverPort),
  }
}

/** What {@link nativeServerDotEnvLayer} lays over the server's environment. */
export interface NativeDotEnvLayerInput {
  /** `.env` then `.env.local`, the later file winning. */
  dotEnv: Record<string, string>
  config: SupatypeProjectConfig
  /** The Deno port dev checked was free. */
  denoPort: number
  /** The shell and `.env`, for an `env("NAME")` mailer secret. Defaults to `dotEnv`. */
  environment?: MailerEnvironment
}

/** The last layer of supatype-server's environment on the native path: `.env` and what follows it. */
export function nativeServerDotEnvLayer({ dotEnv, config, denoPort, environment }: NativeDotEnvLayerInput): Record<string, string> {
  return {
    // A blank mailer value init scaffolded into .env does not erase the config's.
    ...withoutBlankMailerOverrides(dotEnv, mailerProviderEnv(config.email, environment ?? dotEnv)),
    // auth.email.enableConfirmations and auth.email.enabled unless .env or .env.local sets them,
    // blank counting as unset as `${NAME:-...}` does in the compose file, so native and docker dev
    // agree. A dev stack confirms sign-ups at once when the config does not say.
    [MAILER_AUTOCONFIRM_ENV]: dotEnv[MAILER_AUTOCONFIRM_ENV]?.trim() || configMailerAutoconfirm(config, "dev"),
    [EMAIL_ENABLED_ENV]: dotEnv[EMAIL_ENABLED_ENV]?.trim() || configEmailEnabled(config),
    // `ctx.dbUrl`, as the compose file gives the worker image: SUPATYPE_FUNCTIONS_DB_URL or nothing.
    // Deno inherits the server's environment, and a worker with no SUPATYPE_DB_URL falls back to
    // DATABASE_URL, which here is the auth service's admin URL.
    SUPATYPE_DB_URL: dotEnv["SUPATYPE_FUNCTIONS_DB_URL"]?.trim() ?? "",
    // Last, so the port dev checked is the port Deno gets: a value in .env or .env.local, blank
    // included, would otherwise replace it.
    [DENO_PORT_ENV]: String(denoPort),
  }
}

/**
 * The anon and service-role keys native dev starts the server with, the service-role key also
 * written to the file the functions worker reads it from, until dev exits.
 *
 * The keys in `.env` while they verify, as Docker dev uses. A pair signed afresh each run left
 * `.env`'s SERVICE_ROLE_KEY refused by the admin API, which compares the key as a string.
 *
 * A blank or missing SERVICE_ROLE_KEY in `.env` is filled with the key the server starts with, as
 * Docker dev does. The ready panel shows only a fingerprint and points at `.env` for the key
 * (0.9.1 release test, S37), so it has to be there. A value the user set is never replaced.
 */
export function nativeDevApiKeys(cwd: string): DevApiKeys {
  const keys = devApiKeys(cwd)
  if ((readEnvFile(cwd)["SERVICE_ROLE_KEY"]?.trim() ?? "") === "") {
    upsertEnvFile(cwd, { SERVICE_ROLE_KEY: keys.serviceRoleKey })
  }
  writeServiceRoleKeyFileUntilExit(devServiceRoleKeyPath(cwd), keys.serviceRoleKey)
  return keys
}
