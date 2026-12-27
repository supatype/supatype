/**
 * The secrets the local stack runs with.
 *
 * **Read from `.env`, never pinned back into it.** These used to be hardcoded constants that
 * `supatype dev` wrote to `.env` on every run, which meant a project could not hold its own
 * secrets: whatever `supatype init` or the developer put there was replaced by the published
 * defaults on the next `dev`, and the same `.env` then went to a server. Resolving instead of
 * pinning is what lets a generated secret survive to production.
 *
 * The constants remain as *fallbacks* so a project without `.env` still starts, and so the
 * behaviour of an existing project is unchanged.
 */

import { randomBytes } from "node:crypto"
import { hasEnvValue, readEnvFile, readEnvValue, upsertEnvFile } from "./env-file.js"
import { databaseUrlHostPort, localDatabaseUrl } from "./db-port.js"
import {
  DB_DECRYPTION_KEYS_ENV,
  DB_ENCRYPTION_ENABLED_ENV,
  DB_ENCRYPTION_KEY_ENV,
  DB_ENCRYPTION_KEY_ID_ENV,
  DbEncryptionKeyError,
  assertUsableDbEncryptionKey,
  generateDbEncryptionKey,
  hasNoDbEncryptionKey,
  nativeDbEncryptionEnv,
  readDbEncryption,
} from "./db-encryption.js"
import { generateRandomKey } from "./random-key.js"
import { verifyJwt } from "./jwt.js"
import {
  GIVEN_JWT_SECRET_REMEDY,
  JWT_SECRET_REMEDY,
  jwtSecretTooShort,
  jwtSecretUnwritable,
} from "./jwt-secret-rules.js"
import { usesExternalDatabase, type SupatypeProjectConfig } from "./project-config.js"

/**
 * The secret the gateway presents to the control plane, and the only thing the control plane
 * accepts as proof a request came through the gateway.
 *
 * The control plane listens on the compose network, which the functions worker shares, and the
 * worker runs user code. So the compose file hands this to the server and the control plane and
 * to nothing else.
 */
export const CONTROL_PLANE_SECRET_ENV = "SUPATYPE_CONTROL_PLANE_SECRET"

/**
 * Generate the control plane secret into `.env` when the project has none.
 *
 * **Generated, unlike the fallbacks below.** Those keep the value an existing project has been
 * running with, because changing it would break tokens or a database volume. Nothing holds a
 * control plane secret before it is written, so there is nothing to preserve, and a published
 * default would be readable by the very code it keeps out.
 *
 * Written once and then left alone: `.env` is compose's input, so a value that changed on every
 * run would restart the server and the control plane every time. A project that predates the
 * secret gets one on its next `dev` or `self-host` command, and compose recreates both services
 * because their environment changed.
 */
export function ensureControlPlaneSecret(cwd: string): void {
  ensureGeneratedSecret(cwd, CONTROL_PLANE_SECRET_ENV)
}

/** Write a new random secret under `name` into `.env` when the project has none, and never change it after. */
function ensureGeneratedSecret(cwd: string, name: string): void {
  if (hasEnvValue(cwd, name)) return
  upsertEnvFile(cwd, { [name]: generateRandomKey() })
}

/**
 * Generate the database encryption key into `.env` when the project has none, and never turn it on.
 *
 * **Never generated over a key that exists.** A lost key locks out every password and MFA factor, so a
 * half-present set (an id without a key, a decryption list missing the current id, a different key under
 * the same id) stops with an error instead of being repaired. Encryption on with no key stops too: the
 * rows it wrapped need the key that wrapped them. Written once and left alone, as `.env` is compose's
 * input. `DB_ENCRYPTION_ENABLED` is only ever set by `init` for local dev and by
 * `supatype keys encryption --enable`.
 *
 * @returns true when a key was generated.
 */
export function ensureDbEncryptionKey(cwd: string, now: Date = new Date()): boolean {
  const { env, enabled } = readDbEncryption(readEnvFile(cwd))
  if (hasNoDbEncryptionKey(env)) {
    if (enabled) {
      throw new DbEncryptionKeyError(`${DB_ENCRYPTION_ENABLED_ENV} is true but .env holds no database encryption key.`)
    }
    const { keyId, key, decryptionKeys } = generateDbEncryptionKey(now)
    upsertEnvFile(cwd, {
      [DB_ENCRYPTION_KEY_ID_ENV]: keyId,
      [DB_ENCRYPTION_KEY_ENV]: key,
      [DB_DECRYPTION_KEYS_ENV]: decryptionKeys,
    })
    return true
  }
  assertUsableDbEncryptionKey(env)
  return false
}

/** The native dev server's encryption settings, the key generated into `.env` first when it has none. */
export function nativeDbEncryptionSettings(cwd: string): Record<string, string> {
  ensureDbEncryptionKey(cwd)
  return nativeDbEncryptionEnv(cwd)
}

/**
 * The secret that lets the auth server believe the end-user address a request passes on
 * (`St-Forwarded-For`): held by the server, the gateway and the functions worker, and by nothing
 * a project's own code can read. The worker withholds it from user code.
 */
export const FORWARDING_SECRET_ENV = "SUPATYPE_FORWARDING_SECRET"

/**
 * Generate the forwarding secret into `.env` when the project has none, once: `.env` is compose's
 * input, so a value that changed on every run would recreate the server, Kong and the worker each
 * time. A project that predates it gets one on its next `dev` or `self-host` command.
 */
export function ensureForwardingSecret(cwd: string): void {
  ensureGeneratedSecret(cwd, FORWARDING_SECRET_ENV)
}

/**
 * The secret the server signs its calls to the functions worker with, on the routes only the platform
 * calls: hooks, the log tail and the function list. The worker refuses those unsigned. Held by those
 * two alone and never sent; the worker withholds it from user code.
 */
export const WORKER_SECRET_ENV = "SUPATYPE_WORKER_SECRET"

/**
 * Generate the worker secret into `.env` when the project has none, once. A project that predates it
 * gets one on its next `dev` or `self-host` command, and compose recreates the server and the worker.
 */
export function ensureWorkerSecret(cwd: string): void {
  ensureGeneratedSecret(cwd, WORKER_SECRET_ENV)
}

/** The project's worker secret for a server or a worker run on this machine, generated into `.env` first when it has none. */
export function nativeWorkerSecretSettings(cwd: string): Record<string, string> {
  ensureWorkerSecret(cwd)
  const secret = readEnvFile(cwd)[WORKER_SECRET_ENV]?.trim()
  return secret ? { [WORKER_SECRET_ENV]: secret } : {}
}

/**
 * The key the project MCP proves its calls to the server with (Decision-MCP-Token-Passthrough-2026-11-28).
 * The server admits an MCP token only on the MCP's own routes and only on a call proved with it, so a
 * token taken from an MCP client is no use outside the MCP. Held by the server and the `mcp` service
 * and by nothing else.
 */
export const MCP_GATEWAY_KEY_ENV = "SUPATYPE_MCP_GATEWAY_KEY"

/**
 * Generate the MCP gateway key into `.env` when the project has none, once. A project that predates
 * it gets one on its next `dev` or `self-host` command, and compose recreates the server and the MCP.
 */
export function ensureMcpGatewayKey(cwd: string): void {
  ensureGeneratedSecret(cwd, MCP_GATEWAY_KEY_ENV)
}

/**
 * Generate the app MCP data login's password into `.env` when the project has none, once. A project
 * that predates the login gets one on its next `dev` or `self-host` command, so no `.env` ever needs a
 * manual step. Stable on purpose: a value that changed on every run would recreate the server and the db.
 * `dev` sets it on the role when the stack starts (reconcileMcpDataPassword); the image sets it at first boot.
 */
export function ensureMcpDataPassword(cwd: string): void {
  ensureGeneratedSecret(cwd, MCP_DATA_PASSWORD_ENV)
}

/** The `.env` keys holding the login the stack's object store accepts, and the storage service uses. */
export const OBJECT_STORE_ACCESS_KEY_ENV = "SUPATYPE_OBJECT_STORE_ACCESS_KEY"
export const OBJECT_STORE_SECRET_KEY_ENV = "SUPATYPE_OBJECT_STORE_SECRET_KEY"

/** The pair every stack shared before each project had its own (issue 71), as `init` wrote it. */
const SHARED_OBJECT_STORE_LOGIN: Readonly<Record<string, string>> = {
  S3_ACCESS_KEY: "supatype",
  S3_SECRET_KEY: "supatype-secret",
}

export interface ObjectStoreCredentials {
  accessKey: string
  secretKey: string
}

/** A new object store login: 12 random bytes for the key (hex, 24 characters), 32 for the secret. */
export function generateObjectStoreCredentials(): ObjectStoreCredentials {
  return { accessKey: randomBytes(12).toString("hex"), secretKey: randomBytes(32).toString("base64url") }
}

/**
 * The project's object store login, generated into `.env` when it has none.
 *
 * Every stack used to share one published pair, and that pair reads and writes every file in
 * every bucket around the rules the storage service enforces. Generated like the control plane
 * secret: changing it loses nothing, since the object store keeps its files in its volume and the
 * login only decides who may reach them. The compose file restarts the object store when it changes.
 *
 * The shared pair an older `init` wrote under `S3_ACCESS_KEY` and `S3_SECRET_KEY` is taken out of
 * `.env` at the same time, since it no longer opens anything. Other values under those names are
 * an external bucket's own keys, and are left alone.
 */
export function ensureObjectStoreCredentials(cwd: string): ObjectStoreCredentials {
  const env = readEnvFile(cwd)
  const accessKey = env[OBJECT_STORE_ACCESS_KEY_ENV]?.trim()
  const secretKey = env[OBJECT_STORE_SECRET_KEY_ENV]?.trim()
  const sharedLeft = Object.entries(SHARED_OBJECT_STORE_LOGIN).every(([key, value]) => env[key] === value)
  const existing = accessKey && secretKey ? { accessKey, secretKey } : undefined
  if (existing !== undefined && !sharedLeft) return existing
  const credentials = existing ?? generateObjectStoreCredentials()
  upsertEnvFile(
    cwd,
    { [OBJECT_STORE_ACCESS_KEY_ENV]: credentials.accessKey, [OBJECT_STORE_SECRET_KEY_ENV]: credentials.secretKey },
    { remove: sharedLeft ? Object.keys(SHARED_OBJECT_STORE_LOGIN) : [] },
  )
  return credentials
}

/** A new JWT signing secret: 48 random bytes, base64url, so 64 characters. */
export function generateJwtSecret(): string {
  return randomBytes(48).toString("base64url")
}

/** Fallback Postgres superuser password for a project that has none. */
export const FALLBACK_POSTGRES_PASSWORD = "postgres"

/** Fallback password for the role PostgREST connects as. */
export const FALLBACK_AUTHENTICATOR_PASSWORD = "authenticator-local"

/** Fallback password for `supatype_sql_editor`, the role Studio's SQL editor connects as. */
export const FALLBACK_SQL_EDITOR_PASSWORD = "sql-editor-local"

/** The `.env` key holding the SQL editor role's password. */
export const SQL_EDITOR_PASSWORD_ENV = "SUPATYPE_SQL_EDITOR_PASSWORD"

/** Fallback password for `supatype_mcp_data`, the login the app MCP's data pool connects as. */
export const FALLBACK_MCP_DATA_PASSWORD = "mcp-data-local"

/** The `.env` key holding the app MCP data login's password. */
export const MCP_DATA_PASSWORD_ENV = "SUPATYPE_MCP_DATA_PASSWORD"

/**
 * The superuser the bundled Postgres image runs as. Its first start checks the cluster as this
 * role, so it is not a choice the project gets to make, and not a value read from `.env`.
 */
export const BUNDLED_DB_USER = "supatype_admin"

/**
 * The secret the local stack signs and validates tokens with: `.env`'s, or one written there first.
 *
 * Generated rather than defaulted. A published fallback let anyone mint a token for a stack using
 * it, and the docker dev path wrote it into the same `.env` a server reads. A secret a project
 * already has is kept, whatever it is, because replacing it invalidates every token issued. A
 * `.env` without one gets the shell's when it is usable, as everywhere else ({@link newJwtSecret}).
 */
export function devJwtSecret(cwd: string): string {
  const inFile = readEnvValue(cwd, "JWT_SECRET", "")
  if (inFile !== "") return inFile
  const { secret, problem } = newJwtSecret(givenJwtSecret())
  if (problem !== undefined) console.warn(`[supatype] ${problem} Generated a JWT_SECRET for .env instead.`)
  upsertEnvFile(cwd, { JWT_SECRET: secret })
  return secret
}

/**
 * The names compose would take from the shell ahead of `--env-file`, where the CLI wants `.env`'s:
 * the keys in `.env` are signed with its JWT_SECRET, so a different one from the shell would start
 * the stack verifying with a secret those keys do not match, and refuse every request.
 */
export const ENV_FILE_OVER_SHELL = ["JWT_SECRET", "ANON_KEY", "SERVICE_ROLE_KEY"] as const

/** The role a key under each name has to carry. */
const KEY_ROLES = { ANON_KEY: "anon", SERVICE_ROLE_KEY: "service_role" } as const

/**
 * The claims of `key` when the stack would accept it as `role`: signed with `secret`, for that role,
 * and not expiring within `validForSeconds`. Null otherwise. The issuer is not checked, since
 * nothing in the stack checks it.
 */
export function usableKeyClaims(
  key: string,
  role: string,
  secret: string,
  validForSeconds = 0,
): Record<string, unknown> | null {
  const claims = key === "" ? null : verifyJwt(key, secret)
  if (claims === null || claims["role"] !== role) return null
  const expiry = claims["exp"]
  const live = typeof expiry !== "number" || expiry > Math.floor(Date.now() / 1000) + validForSeconds
  return live ? claims : null
}

/**
 * Whether compose runs without the shell's `shellValue` for `name`, so the stack gets `.env`'s.
 * Always when `.env` defines the name. For a key `.env` leaves blank, only when `.env` holds a
 * JWT_SECRET and the shell's key is not one the stack would accept under it ({@link usableKeyClaims}):
 * a usable one is kept, since the compose file requires SERVICE_ROLE_KEY to be set at all.
 */
export function envFileOverridesShell(
  env: Record<string, string>,
  name: (typeof ENV_FILE_OVER_SHELL)[number],
  shellValue: string | undefined,
): boolean {
  if ((env[name] ?? "") !== "") return true
  const secret = env["JWT_SECRET"] ?? ""
  if (name === "JWT_SECRET" || secret === "" || shellValue === undefined || shellValue === "") return false
  return usableKeyClaims(shellValue, KEY_ROLES[name], secret) === null
}

/** A JWT secret given to a run rather than read from `.env`, with where it came from. */
export interface GivenJwtSecret {
  value: string
  source: string
  /** Passed as `--secret`, which is refused rather than overridden when `.env` holds another. */
  fromFlag: boolean
}

/** `--secret` when one was passed, else the shell's JWT_SECRET, which compose reads ahead of `.env`. */
export function givenJwtSecret(flag?: string): GivenJwtSecret | undefined {
  if (flag !== undefined) return { value: flag, source: "--secret", fromFlag: true }
  const fromShell = process.env["JWT_SECRET"]
  if (!fromShell) return undefined
  return { value: fromShell, source: "the JWT_SECRET environment variable", fromFlag: false }
}

/**
 * The secret for a `.env` that has none: `given` when `.env` can hold it and the stack can use it,
 * else a generated one, with why `given` was passed over. For the callers that carry on regardless
 * (`init`, `dev`), where a refusal would strand a half-made project or a starting session.
 */
export function newJwtSecret(given?: GivenJwtSecret): { secret: string; problem?: string } {
  if (given === undefined) return { secret: generateJwtSecret() }
  const problem = jwtSecretUnwritable(given.value, given.source)
  return problem === null ? { secret: given.value } : { secret: generateJwtSecret(), problem }
}

/** The JWT_SECRET keys written into `.env` are signed with, or why there is none to use. */
export type EnvJwtSecret =
  | {
      ok: true
      secret: string
      /** The JWT_SECRET to upsert beside the keys: empty when `.env` already holds it. */
      write: Record<string, string>
      /** Where a newly written secret came from. Its keys have to be signed again. */
      note?: string
      /** A given secret differing from `.env`'s, which is not used. */
      warning?: string
    }
  | { ok: false; problem: string; hints: readonly string[] }

/**
 * The one resolver for the secret that keys written into `.env` are signed with. `.env`'s always
 * wins, since `.env` is what every later run of the stack reads, and compose is run without the
 * shell's copy when `.env` has one (self-host-compose.ts). A `given` secret is written into a `.env`
 * that has none, else one is generated; a `given` one that differs from `.env`'s earns a warning.
 *
 * Checked before anything is written, so keys are never signed with a secret the stack then
 * refuses. A `--secret` that differs from `.env`'s is refused by `keys` before it gets here.
 */
export function resolveEnvJwtSecret(env: Record<string, string>, given?: GivenJwtSecret): EnvJwtSecret {
  const inFile = env["JWT_SECRET"] ?? ""
  if (inFile === "") return writtenEnvJwtSecret(given)
  const short = jwtSecretTooShort(inFile)
  if (short !== null) return { ok: false, problem: short, hints: JWT_SECRET_REMEDY }
  const warning = ignoredJwtSecretWarning(inFile, given)
  return { ok: true, secret: inFile, write: {}, ...(warning !== undefined && { warning }) }
}

/** The one line said when `given` differs from `.env`'s JWT_SECRET, which is used instead. */
export function ignoredJwtSecretWarning(inFile: string, given: GivenJwtSecret | undefined): string | undefined {
  if (given === undefined || given.value === inFile) return undefined
  return `${given.source} differs from the JWT_SECRET in .env, so this run uses the one in .env.`
}

function writtenEnvJwtSecret(given: GivenJwtSecret | undefined): EnvJwtSecret {
  const secret = given?.value ?? generateJwtSecret()
  const problem = given === undefined ? null : jwtSecretUnwritable(secret, given.source)
  if (problem !== null) return { ok: false, problem, hints: GIVEN_JWT_SECRET_REMEDY }
  const from =
    given === undefined ? "Generated a JWT_SECRET in .env" : `Wrote JWT_SECRET into .env from ${given.source}`
  const note =
    `${from}, since .env had none, and signed ANON_KEY and SERVICE_ROLE_KEY with it, ` +
    "replacing any keys .env held."
  return { ok: true, secret, write: { JWT_SECRET: secret }, note }
}

/** The password for the Postgres superuser the engine and server connect as. */
export function devPostgresPassword(cwd: string): string {
  return readEnvValue(cwd, "POSTGRES_PASSWORD", FALLBACK_POSTGRES_PASSWORD)
}

/**
 * The native superuser's password: `.env`'s, or a generated one written there first.
 *
 * Native Postgres checks passwords now, so the published fallback would be a superuser password
 * anyone can look up. Unlike the docker path there is no volume baked with an older password to
 * stay compatible with: a native cluster made before is converted from trust on its next start
 * and given this one.
 */
export function ensureNativeSuperuserPassword(cwd: string): string {
  ensureGeneratedPassword(cwd, "POSTGRES_PASSWORD")
  return devPostgresPassword(cwd)
}

/**
 * The native `authenticator` password, generated the same way. It is set on the role at every
 * start (native-roles-sql.ts), and the role reaches `service_role`, so a published value would
 * open every table.
 */
export function ensureNativeAuthenticatorPassword(cwd: string): string {
  ensureGeneratedPassword(cwd, "AUTHENTICATOR_PASSWORD")
  return devAuthenticatorPassword(cwd)
}

/** The `.env` key holding the project's RESP keyspace password, as the image and the server read it. */
export const KEYSPACE_PASSWORD_ENV = "SUPATYPE_KEYSPACE_PASSWORD"

/** The credential the keyspace password belongs to: the user the image and native dev create. */
export const KEYSPACE_USERNAME = "supatype"

/**
 * The project's keyspace password: `.env`'s, or a generated one written there first (0.9.2 release
 * test, N-RB2). The keyspace holds nothing that outlives its password, so a new one costs nothing,
 * and a value the developer set is never replaced. Docker, self-host and native dev share it.
 */
export function ensureKeyspacePassword(cwd: string): string {
  ensureGeneratedPassword(cwd, KEYSPACE_PASSWORD_ENV)
  return readEnvValue(cwd, KEYSPACE_PASSWORD_ENV, "")
}

function ensureGeneratedPassword(cwd: string, key: string): void {
  if (!hasEnvValue(cwd, key)) upsertEnvFile(cwd, { [key]: randomBytes(24).toString("base64url") })
}

/**
 * The password for `authenticator`, the role PostgREST connects as.
 *
 * Separate from {@link devPostgresPassword} for the same reason the deployed paths keep them
 * apart: rotating the operator's database password must not take the REST API down.
 */
export function devAuthenticatorPassword(cwd: string): string {
  return readEnvValue(cwd, "AUTHENTICATOR_PASSWORD", FALLBACK_AUTHENTICATOR_PASSWORD)
}

/**
 * The password for `supatype_sql_editor`, the non-superuser role Studio's SQL editor connects as.
 *
 * Its own credential for the same reason as {@link devAuthenticatorPassword}: rotating the
 * owner's password must not lock the editor out, and the editor must never hold the owner's.
 */
export function devSqlEditorPassword(cwd: string): string {
  return readEnvValue(cwd, SQL_EDITOR_PASSWORD_ENV, FALLBACK_SQL_EDITOR_PASSWORD)
}

/**
 * The password for `supatype_mcp_data`, the login the app MCP's data pool connects as. It can become
 * `authenticated` and nothing else, which is why the pool does not use `authenticator`, a member of
 * `service_role`. Its own credential, kept apart from every other password.
 */
export function devMcpDataPassword(cwd: string): string {
  return readEnvValue(cwd, MCP_DATA_PASSWORD_ENV, FALLBACK_MCP_DATA_PASSWORD)
}

/**
 * The native `supatype_mcp_data` password, generated the same way as the authenticator's. It is set
 * on the role at every start (native-roles-sql.ts).
 */
export function ensureNativeMcpDataPassword(cwd: string): string {
  ensureGeneratedPassword(cwd, MCP_DATA_PASSWORD_ENV)
  return devMcpDataPassword(cwd)
}

/**
 * The secrets that are missing from `.env` and must be written so the stack can start.
 *
 * The compose template requires these with `${VAR:?}` rather than defaulting them, because a
 * default is how a published constant ends up signing a real deployment's tokens. That only
 * works if something guarantees presence, this does, for any project that predates
 * `supatype init` writing them.
 *
 * **Fills with the fallback, does not generate.** Preserving the value such a project has been
 * running with is the point: a new `POSTGRES_PASSWORD` would not match the password baked into an
 * existing Postgres volume, which `initdb` only sets once. New projects get generated values from
 * `init`; existing ones keep working and are no worse off than before.
 *
 * Not `JWT_SECRET`: {@link devJwtSecret} generates that one, and every caller signs its keys
 * through it before this runs.
 *
 * `POSTGRES_PASSWORD` only for the bundled database. An external one is reached through the
 * operator's `DATABASE_URL`, and a fallback password beside it describes a credential that does
 * not exist.
 */
export function seedMissingLocalSecrets(
  cwd: string,
  config: SupatypeProjectConfig,
): Record<string, string> {
  const out: Record<string, string> = {}
  if (!usesExternalDatabase(config) && !hasEnvValue(cwd, "POSTGRES_PASSWORD")) {
    out.POSTGRES_PASSWORD = FALLBACK_POSTGRES_PASSWORD
  }
  if (!hasEnvValue(cwd, "AUTHENTICATOR_PASSWORD")) {
    out.AUTHENTICATOR_PASSWORD = FALLBACK_AUTHENTICATOR_PASSWORD
  }
  if (!hasEnvValue(cwd, SQL_EDITOR_PASSWORD_ENV)) {
    out[SQL_EDITOR_PASSWORD_ENV] = FALLBACK_SQL_EDITOR_PASSWORD
  }
  return out
}

/**
 * The database identity the local stack connects with, seeded, never overwritten.
 *
 * `POSTGRES_DB` in particular is *project configuration*: `supatype init` sets it to the
 * project name, and the running container's database was created from it. Rewriting it to a
 * default afterwards points every tool at a database that does not exist, observed as
 * `supatype push` failing with `FATAL: database "supatype" does not exist` on a project called
 * something else, because the push path rewrote `.env` after `self-host compose up` had already
 * created the database under its real name.
 *
 * Seeded values match the compose file's own `${VAR:-default}`, so an absent key behaves
 * exactly as it did before.
 *
 * Nothing for an external database: both keys describe the bundled `db` container, and the
 * operator's `DATABASE_URL` already names the user and database the stack connects to.
 */
export function seedMissingDatabaseIdentity(
  cwd: string,
  config: SupatypeProjectConfig,
): Record<string, string> {
  const out: Record<string, string> = {}
  if (usesExternalDatabase(config)) return out
  if (!hasEnvValue(cwd, "POSTGRES_USER")) out.POSTGRES_USER = BUNDLED_DB_USER
  if (!hasEnvValue(cwd, "POSTGRES_DB")) out.POSTGRES_DB = "supatype"
  return out
}

/** Who the local database belongs to and what it is called, as the stack was created with it. */
export interface DevDatabaseIdentity {
  user: string
  password: string
  database: string
}

/**
 * The local database's owner, password and name.
 *
 * The password and database name are the project's own, read from `.env`. The user is always
 * {@link BUNDLED_DB_USER}: the bundled image runs as that role whatever `.env` says.
 *
 * Every `psql` the CLI runs in the `db` container and every connection string it writes comes
 * through here, so a project's own credentials cannot be read by one path and assumed by another.
 */
export function devDatabaseIdentity(cwd: string): DevDatabaseIdentity {
  return devDatabaseIdentityOf(readEnvFile(cwd))
}

/** {@link devDatabaseIdentity} from `.env` values already read. */
export function devDatabaseIdentityOf(env: Readonly<Record<string, string>>): DevDatabaseIdentity {
  return {
    user: BUNDLED_DB_USER,
    password: env["POSTGRES_PASSWORD"] || FALLBACK_POSTGRES_PASSWORD,
    database: env["POSTGRES_DB"] || "supatype",
  }
}

/** What else a URL must match to name the local database, beyond this machine and its name. */
export interface DevDatabaseMatch {
  /** The host port it must name; any when absent. */
  port?: number
  /** Its user and password must be the identity's: the URL the CLI itself writes. */
  credentials?: true
}

/**
 * The one definition of "this project's own local database": a URL naming this machine and the
 * identity's database, and, as asked, the port the stack publishes or the identity's credentials.
 * `push` asks with the port, to know a target is the stack it runs; `.env`'s owner asks with the
 * credentials, to know a URL is the one the CLI writes (database-url-owner.ts).
 */
export function isDevDatabaseUrl(value: string, identity: DevDatabaseIdentity, match: DevDatabaseMatch = {}): boolean {
  const url = localDatabaseUrl(value)
  if (url === null || url.pathname.replace(/^\//, "") !== identity.database) return false
  if (match.port !== undefined && databaseUrlHostPort(value)?.port !== match.port) return false
  return (
    match.credentials !== true ||
    (decodedOrUndefined(url.username) === identity.user && decodedOrUndefined(url.password) === identity.password)
  )
}

/**
 * A URL component percent-decoded, or undefined when it is not valid percent-encoding (a `%` that
 * starts no escape). The CLI writes what it can decode, so such a URL is the developer's own.
 */
function decodedOrUndefined(component: string): string | undefined {
  try {
    return decodeURIComponent(component)
  } catch {
    return undefined
  }
}

/** A connection string to the local database at `hostPort`, `db:5432` inside the network. */
export function devDatabaseUrl(cwd: string, hostPort: string): string {
  const { user, password, database } = devDatabaseIdentity(cwd)
  return `postgresql://${user}:${encodeURIComponent(password)}@${hostPort}/${database}?sslmode=disable`
}

/**
 * A short, non-reversible tag for a secret, safe to print.
 *
 * The ready panel used to echo the JWT secret in full, which was harmless while it was a
 * published constant and is not once it is the project's own.
 */
export function secretFingerprint(secret: string): string {
  let hash = 5381
  for (let i = 0; i < secret.length; i++) hash = ((hash << 5) + hash + secret.charCodeAt(i)) | 0
  return (hash >>> 0).toString(16).padStart(8, "0")
}
