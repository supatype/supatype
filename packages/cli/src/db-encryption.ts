/**
 * The database encryption key: one per project, wrapping every password hash, MFA secret and
 * session HMAC key the auth server stores.
 *
 * **A lost key locks out every password and MFA factor.** So nothing here ever generates over a key
 * that exists, nothing prints the key, and switching encryption on is a separate step
 * (`supatype keys encryption --enable`) that asks the owner to prove they hold a backup first.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { readEnvFile } from "./env-file.js"

export const DB_ENCRYPTION_KEY_ID_ENV = "DB_ENCRYPTION_KEY_ID"
export const DB_ENCRYPTION_KEY_ENV = "DB_ENCRYPTION_KEY"
export const DB_DECRYPTION_KEYS_ENV = "DB_DECRYPTION_KEYS"
export const DB_ENCRYPTION_ENABLED_ENV = "DB_ENCRYPTION_ENABLED"

/** The server settings the four `.env` names map to. */
const SERVER_ENCRYPT = "SUPATYPE_SECURITY_DB_ENCRYPTION_ENCRYPT"
const SERVER_KEY_ID = "SUPATYPE_SECURITY_DB_ENCRYPTION_ENCRYPTION_KEY_ID"
const SERVER_KEY = "SUPATYPE_SECURITY_DB_ENCRYPTION_ENCRYPTION_KEY"
const SERVER_DECRYPTION_KEYS = "SUPATYPE_SECURITY_DB_ENCRYPTION_DECRYPTION_KEYS"

/** The key is raw base64url of exactly 32 bytes: 43 characters. */
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/

export interface DbEncryptionKey {
  keyId: string
  key: string
  /** The decryption list as `.env` holds it: `<id>:<key>`. */
  decryptionKeys: string
}

/** The first 8 hex characters of sha256 of the key: what a person compares against their backup. */
export function dbEncryptionKeyFingerprint(key: string): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 8)
}

/** True when the two keys are equal, compared in constant time (over fixed length digests, so length does not leak). */
export function dbEncryptionKeysMatch(given: string, actual: string): boolean {
  const digest = (value: string): Buffer => createHash("sha256").update(value).digest()
  return timingSafeEqual(digest(given), digest(actual))
}

/** `k<yyyymmdd>-<8 hex of sha256(key)>`, the day in UTC. Unique per key, so a wrong key under a known id cannot happen. */
export function dbEncryptionKeyId(key: string, now: Date): string {
  const day = now.toISOString().slice(0, 10).replace(/-/g, "")
  return `k${day}-${dbEncryptionKeyFingerprint(key)}`
}

/** A new key: 32 random bytes, raw base64url. */
export function generateDbEncryptionKey(now: Date = new Date()): DbEncryptionKey {
  const key = randomBytes(32).toString("base64url")
  const keyId = dbEncryptionKeyId(key, now)
  return { keyId, key, decryptionKeys: `${keyId}:${key}` }
}

/** Why the key lines in `.env` cannot be used, in words that say what to do. Thrown, never worked around. */
export class DbEncryptionKeyError extends Error {
  constructor(problem: string) {
    super(
      `${problem} Nothing was changed: a database encryption key that is replaced or lost locks out ` +
        "every password and MFA factor. Restore the key lines from your backup into .env.",
    )
    this.name = "DbEncryptionKeyError"
  }
}

/** What `.env` holds for the key, trimmed, with blank counted as absent. */
export interface DbEncryptionEnv {
  keyId: string
  key: string
  decryptionKeys: string
  enabled: string
}

export function readDbEncryptionEnv(env: Readonly<Record<string, string>>): DbEncryptionEnv {
  const value = (name: string): string => env[name]?.trim() ?? ""
  return {
    keyId: value(DB_ENCRYPTION_KEY_ID_ENV),
    key: value(DB_ENCRYPTION_KEY_ENV),
    decryptionKeys: value(DB_DECRYPTION_KEYS_ENV),
    enabled: value(DB_ENCRYPTION_ENABLED_ENV),
  }
}

/** True when `.env` asks for encryption on. Anything but `true` is off, which is what compose renders. */
export function dbEncryptionEnabled(env: DbEncryptionEnv): boolean {
  return env.enabled.toLowerCase() === "true"
}

/** The key of `id` in a `id:key,id2:key2` list, or undefined. */
function decryptionKeyFor(list: string, id: string): string | undefined {
  for (const entry of list.split(",")) {
    const at = entry.trim().indexOf(":")
    if (at > 0 && entry.trim().slice(0, at) === id) return entry.trim().slice(at + 1)
  }
  return undefined
}

/**
 * Stop unless the three key lines are a consistent set: an id, a 32 byte key, and a decryption list
 * that holds that key under that id. Returns normally for a usable set.
 */
export function assertUsableDbEncryptionKey(env: DbEncryptionEnv): void {
  if (env.keyId === "") throw new DbEncryptionKeyError(`${DB_ENCRYPTION_KEY_ENV} is set but ${DB_ENCRYPTION_KEY_ID_ENV} is missing from .env.`)
  if (env.key === "") throw new DbEncryptionKeyError(`${DB_ENCRYPTION_KEY_ID_ENV} is ${env.keyId} but ${DB_ENCRYPTION_KEY_ENV} is missing from .env.`)
  if (!KEY_PATTERN.test(env.key)) {
    throw new DbEncryptionKeyError(`${DB_ENCRYPTION_KEY_ENV} is not 32 bytes of base64url (43 characters).`)
  }
  const listed = decryptionKeyFor(env.decryptionKeys, env.keyId)
  if (listed === undefined) {
    throw new DbEncryptionKeyError(`${DB_DECRYPTION_KEYS_ENV} does not list the current key id ${env.keyId}.`)
  }
  if (listed !== env.key) {
    throw new DbEncryptionKeyError(`${DB_DECRYPTION_KEYS_ENV} holds a different key under ${env.keyId} than ${DB_ENCRYPTION_KEY_ENV}.`)
  }
}

/** True when `.env` holds none of the three key lines. */
export function hasNoDbEncryptionKey(env: DbEncryptionEnv): boolean {
  return env.keyId === "" && env.key === "" && env.decryptionKeys === ""
}

/**
 * The server service's `environment:` lines for compose.
 *
 * ENCRYPT is always `true` or `false`, never empty: an empty value stops the server starting. The key
 * lines are required (`:?`) only when `.env` says encryption is on, so a project with it off and no key
 * yet still starts. With it on, a missing key stops compose with a message, not a server that decrypts
 * nothing.
 */
export function composeDbEncryptionEnv(enabled: boolean): string {
  const need = (name: string): string =>
    enabled ? `\${${name}:?${name} is missing from .env}` : `\${${name}:-}`
  return (
    "      # Database encryption key (DB_ENCRYPTION_* in .env). Off until `supatype keys encryption --enable`.\n" +
    `      ${SERVER_ENCRYPT}: "\${${DB_ENCRYPTION_ENABLED_ENV}:-false}"\n` +
    `      ${SERVER_KEY_ID}: "${need(DB_ENCRYPTION_KEY_ID_ENV)}"\n` +
    `      ${SERVER_KEY}: "${need(DB_ENCRYPTION_KEY_ENV)}"\n` +
    `      ${SERVER_DECRYPTION_KEYS}: "${need(DB_DECRYPTION_KEYS_ENV)}"\n`
  )
}

/**
 * The same four settings for the native dev server, from `.env`. ENCRYPT is always `true` or `false`;
 * the key settings are left out while blank, which the server accepts with encryption off.
 */
export function nativeDbEncryptionEnv(cwd: string): Record<string, string> {
  const env = readDbEncryptionEnv(readEnvFile(cwd))
  const enabled = dbEncryptionEnabled(env)
  if (enabled) assertUsableDbEncryptionKey(env)
  const present = (name: string, value: string): Record<string, string> => (value === "" ? {} : { [name]: value })
  return {
    [SERVER_ENCRYPT]: enabled ? "true" : "false",
    ...present(SERVER_KEY_ID, env.keyId),
    ...present(SERVER_KEY, env.key),
    ...present(SERVER_DECRYPTION_KEYS, env.decryptionKeys),
  }
}

/** The `.env` text `init` writes for a new project: the generated key lines, and whether it is on. */
export function dbEncryptionEnvSection(enabled: boolean, now: Date = new Date()): string {
  const { keyId, key, decryptionKeys } = generateDbEncryptionKey(now)
  return `# Database encryption key. It encrypts password hashes and MFA secrets at rest, one key for this
# project. BACK IT UP: losing it locks out every password and MFA factor, and nothing can recover it.
# Never change a key already in use; a new key is added to the decryption list beside the old one.
${DB_ENCRYPTION_KEY_ID_ENV}=${keyId}
${DB_ENCRYPTION_KEY_ENV}=${key}
${DB_DECRYPTION_KEYS_ENV}=${decryptionKeys}
${DB_ENCRYPTION_ENABLED_ENV}=${enabled ? "true" : "false"}`
}
