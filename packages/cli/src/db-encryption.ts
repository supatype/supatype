/**
 * The database encryption key: one per project, wrapping every password hash, MFA secret and
 * session HMAC key the auth server stores.
 *
 * **A lost key locks out every password and MFA factor.** So nothing here ever generates over a key
 * that exists, nothing prints the key, and switching encryption on is a separate step
 * (`supatype keys encryption --enable`) that asks the owner to prove they hold a backup first.
 */

import { createHash, timingSafeEqual } from "node:crypto"
import { readEnvFile } from "./env-file.js"
import { generateRandomKey } from "./random-key.js"

export const DB_ENCRYPTION_KEY_ID_ENV = "DB_ENCRYPTION_KEY_ID"
export const DB_ENCRYPTION_KEY_ENV = "DB_ENCRYPTION_KEY"
export const DB_DECRYPTION_KEYS_ENV = "DB_DECRYPTION_KEYS"
export const DB_ENCRYPTION_ENABLED_ENV = "DB_ENCRYPTION_ENABLED"

/**
 * The server setting each `.env` name maps to. The one table the compose file and native dev both
 * render from, so the two cannot name a setting differently.
 */
const SERVER_SETTINGS = {
  enabled: { env: DB_ENCRYPTION_ENABLED_ENV, server: "SUPATYPE_SECURITY_DB_ENCRYPTION_ENCRYPT" },
  keyId: { env: DB_ENCRYPTION_KEY_ID_ENV, server: "SUPATYPE_SECURITY_DB_ENCRYPTION_ENCRYPTION_KEY_ID" },
  key: { env: DB_ENCRYPTION_KEY_ENV, server: "SUPATYPE_SECURITY_DB_ENCRYPTION_ENCRYPTION_KEY" },
  decryptionKeys: { env: DB_DECRYPTION_KEYS_ENV, server: "SUPATYPE_SECURITY_DB_ENCRYPTION_DECRYPTION_KEYS" },
} as const

/** The three key settings, in the order they are rendered. */
const KEY_SETTINGS = [SERVER_SETTINGS.keyId, SERVER_SETTINGS.key, SERVER_SETTINGS.decryptionKeys] as const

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
  const key = generateRandomKey()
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
}

/** The key lines `.env` holds, and whether it asks for encryption on. */
export interface DbEncryptionSettings {
  env: DbEncryptionEnv
  /** True when `DB_ENCRYPTION_ENABLED` is `true` in any case; anything else, blank included, is off. */
  enabled: boolean
}

/** The one reader of the four `.env` names: every caller that needs the key or the switch reads it here. */
export function readDbEncryption(values: Readonly<Record<string, string>>): DbEncryptionSettings {
  const value = (name: string): string => values[name]?.trim() ?? ""
  return {
    env: {
      keyId: value(SERVER_SETTINGS.keyId.env),
      key: value(SERVER_SETTINGS.key.env),
      decryptionKeys: value(SERVER_SETTINGS.decryptionKeys.env),
    },
    enabled: value(SERVER_SETTINGS.enabled.env).toLowerCase() === "true",
  }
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
 * ENCRYPT is the computed switch rendered as `true` or `false`, as native dev passes it, so a
 * differently cased `DB_ENCRYPTION_ENABLED=TRUE` means the same in both and the value is never empty
 * (an empty value stops the server starting). The key lines are required (`:?`) only when encryption
 * is on, so a project with it off and no key yet still starts. With it on, a missing key stops compose
 * with a message, not a server that decrypts nothing.
 */
export function composeDbEncryptionEnv(enabled: boolean): string {
  const need = (name: string): string =>
    enabled ? `\${${name}:?${name} is missing from .env}` : `\${${name}:-}`
  const keyLines = KEY_SETTINGS.map(({ env, server }) => `      ${server}: "${need(env)}"\n`).join("")
  return (
    "      # Database encryption key (DB_ENCRYPTION_* in .env). Off until `supatype keys encryption --enable`.\n" +
    `      ${SERVER_SETTINGS.enabled.server}: "${enabled ? "true" : "false"}"\n` +
    keyLines
  )
}

/**
 * The same four settings for the native dev server, from `.env`. ENCRYPT is always `true` or `false`;
 * the key settings are left out while blank, which the server accepts with encryption off.
 */
export function nativeDbEncryptionEnv(cwd: string): Record<string, string> {
  const { env, enabled } = readDbEncryption(readEnvFile(cwd))
  if (enabled) assertUsableDbEncryptionKey(env)
  const present = (server: string, value: string): Record<string, string> => (value === "" ? {} : { [server]: value })
  return {
    [SERVER_SETTINGS.enabled.server]: enabled ? "true" : "false",
    ...present(SERVER_SETTINGS.keyId.server, env.keyId),
    ...present(SERVER_SETTINGS.key.server, env.key),
    ...present(SERVER_SETTINGS.decryptionKeys.server, env.decryptionKeys),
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
