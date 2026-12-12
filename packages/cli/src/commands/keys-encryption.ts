import type { Command } from "commander"
import { readEnvFile, upsertEnvFile } from "../env-file.js"
import {
  DB_ENCRYPTION_ENABLED_ENV,
  DbEncryptionKeyError,
  assertUsableDbEncryptionKey,
  dbEncryptionEnabled,
  dbEncryptionKeyFingerprint,
  hasNoDbEncryptionKey,
  readDbEncryptionEnv,
} from "../db-encryption.js"
import { errorMessage } from "../error-message.js"
import { fatalError } from "../ui/fatal.js"
import { isInteractive } from "../ui/interactive.js"
import { info, plain, success } from "../ui/messages.js"
import { promptText } from "../ui/prompts.js"

interface EncryptionOptions {
  enable?: boolean
  fingerprint?: string
}

/** The key as the confirm command sees it: its id and whether encryption is already on. Never the key. */
export interface DbEncryptionKeyStatus {
  keyId: string
  enabled: boolean
}

export type EnableDbEncryptionResult =
  | { ok: true; keyId: string; alreadyEnabled: boolean }
  | { ok: false; reason: string }

/**
 * The project's key id and state, or why there is no usable key. Refuses a half-present key rather
 * than describing it, since turning encryption on over one would wrap rows with a key nobody can restore.
 */
export function dbEncryptionKeyStatus(cwd: string): DbEncryptionKeyStatus {
  const env = readDbEncryptionEnv(readEnvFile(cwd))
  if (hasNoDbEncryptionKey(env)) {
    throw new DbEncryptionKeyError(
      "There is no database encryption key in .env yet. Run `supatype self-host compose up` or `supatype dev` to generate one, then back it up.",
    )
  }
  assertUsableDbEncryptionKey(env)
  return { keyId: env.keyId, enabled: dbEncryptionEnabled(env) }
}

/**
 * Turn database encryption on when `given` is the fingerprint of the key in `.env`: the first 8 hex
 * characters of sha256 of the key, which the owner reads off their backup. A wrong or blank fingerprint
 * changes nothing. Case and surrounding space are ignored; nothing else is.
 */
export function enableDbEncryption(cwd: string, given: string): EnableDbEncryptionResult {
  const env = readDbEncryptionEnv(readEnvFile(cwd))
  assertUsableDbEncryptionKey(env)
  const expected = dbEncryptionKeyFingerprint(env.key)
  if (given.trim().toLowerCase() !== expected) {
    return {
      ok: false,
      reason:
        "That fingerprint does not match the key in .env. Encryption stays off. Check the backup you read it " +
        "from is the copy of this project's DB_ENCRYPTION_KEY, and that the key in .env has not been replaced.",
    }
  }
  if (dbEncryptionEnabled(env)) return { ok: true, keyId: env.keyId, alreadyEnabled: true }
  upsertEnvFile(cwd, { [DB_ENCRYPTION_ENABLED_ENV]: "true" })
  return { ok: true, keyId: env.keyId, alreadyEnabled: false }
}

/** `supatype keys encryption`: shows the key id and state, and with `--enable` asks for the fingerprint first. */
export function registerKeysEncryption(keys: Command): void {
  keys
    .command("encryption")
    .description(
      "Show the database encryption key id and whether encryption is on. With --enable, confirm your " +
        "backup by its fingerprint, then switch it on",
    )
    .option("--enable", "Switch database encryption on after confirming the fingerprint of your key backup")
    .option(
      "--fingerprint <hex>",
      "The key's fingerprint, read from your backup (first 8 hex of sha256 of DB_ENCRYPTION_KEY). Needed when not at a terminal",
    )
    .action(async (opts: EncryptionOptions) => {
      try {
        await runKeysEncryption(process.cwd(), opts)
      } catch (err) {
        if (err instanceof DbEncryptionKeyError) fatalError(err.message)
        fatalError(errorMessage(err))
      }
    })
}

async function runKeysEncryption(cwd: string, opts: EncryptionOptions): Promise<void> {
  const status = dbEncryptionKeyStatus(cwd)
  plain(`Database encryption key id: ${status.keyId}`)
  plain(`Encryption: ${status.enabled ? "on" : "off"}`)
  if (opts.enable !== true) {
    if (!status.enabled) plain("\nRun `supatype keys encryption --enable` once your key is backed up.")
    return
  }
  const given = await fingerprintFrom(opts)
  const result = enableDbEncryption(cwd, given)
  if (!result.ok) fatalError(result.reason)
  if (result.alreadyEnabled) {
    info("Database encryption is already on.")
    return
  }
  success(`Database encryption is on for key ${result.keyId}.`)
  plain("Restart the stack to apply it: `supatype self-host compose up -d` (or restart `supatype dev`).")
}

/** The fingerprint from `--fingerprint`, else asked for at a terminal. Never read from `.env`. */
async function fingerprintFrom(opts: EncryptionOptions): Promise<string> {
  if (opts.fingerprint !== undefined) return opts.fingerprint
  if (!isInteractive()) {
    return fatalError("Pass the key's fingerprint with --fingerprint <hex> when not at a terminal.", [
      "The fingerprint is the first 8 hex characters of the sha256 of DB_ENCRYPTION_KEY, read from your backup copy.",
    ])
  }
  plain(
    "\nBefore switching encryption on, confirm you hold a backup of DB_ENCRYPTION_KEY. Losing the key locks out\n" +
      "every password and MFA factor, and nothing can recover it.\n" +
      "Work out the fingerprint from your backup copy, not from .env: the first 8 hex characters of its sha256,\n" +
      "for example `printf %s \"<the key from your backup>\" | sha256sum | cut -c1-8`.",
  )
  return promptText("Fingerprint from your backup")
}
