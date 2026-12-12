import type { Command } from "commander"
import { readEnvFile, upsertEnvFile } from "../env-file.js"
import {
  DB_ENCRYPTION_ENABLED_ENV,
  DbEncryptionKeyError,
  assertUsableDbEncryptionKey,
  dbEncryptionEnabled,
  dbEncryptionKeysMatch,
  hasNoDbEncryptionKey,
  readDbEncryptionEnv,
} from "../db-encryption.js"
import { errorMessage } from "../error-message.js"
import { fatalError } from "../ui/fatal.js"
import { isInteractive } from "../ui/interactive.js"
import { info, plain, success } from "../ui/messages.js"
import { promptPassword } from "../ui/prompts.js"

interface EncryptionOptions {
  enable?: boolean
  keyStdin?: boolean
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
 * Turn database encryption on when `given` is the whole key from the owner's backup and equals the
 * DB_ENCRYPTION_KEY in `.env`, compared in constant time. A wrong or blank key changes nothing, and
 * neither key is ever put in the result.
 */
export function enableDbEncryption(cwd: string, given: string): EnableDbEncryptionResult {
  const env = readDbEncryptionEnv(readEnvFile(cwd))
  assertUsableDbEncryptionKey(env)
  if (!dbEncryptionKeysMatch(given.trim(), env.key)) {
    return {
      ok: false,
      reason:
        "That key does not match DB_ENCRYPTION_KEY in .env. Encryption stays off. Check the backup you read it " +
        "from is the copy of this project's key, and that the key in .env has not been replaced.",
    }
  }
  if (dbEncryptionEnabled(env)) return { ok: true, keyId: env.keyId, alreadyEnabled: true }
  upsertEnvFile(cwd, { [DB_ENCRYPTION_ENABLED_ENV]: "true" })
  return { ok: true, keyId: env.keyId, alreadyEnabled: false }
}

/** `supatype keys encryption`: shows the key id and state, and with `--enable` asks for the whole key from your backup first. */
export function registerKeysEncryption(keys: Command): void {
  keys
    .command("encryption")
    .description(
      "Show the database encryption key id and whether encryption is on. With --enable, re-enter the key " +
        "from your backup, then switch it on",
    )
    .option("--enable", "Switch database encryption on after you re-enter the key from your backup")
    .option(
      "--key-stdin",
      "With --enable: read the key from your backup on stdin instead of prompting. The only way when not at a terminal",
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
  const given = await keyFromBackup(opts)
  const result = enableDbEncryption(cwd, given)
  if (!result.ok) fatalError(result.reason)
  if (result.alreadyEnabled) {
    info("Database encryption is already on.")
    return
  }
  success(`Database encryption is on for key ${result.keyId}.`)
  plain("Restart the stack to apply it: `supatype self-host compose up -d` (or restart `supatype dev`).")
}

/** Everything a stream sends, as one trimmed string. */
export async function readKeyFromStream(stream: AsyncIterable<string | Uint8Array>): Promise<string> {
  const chunks: string[] = []
  for await (const chunk of stream) chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"))
  return chunks.join("").trim()
}

/**
 * The key from the owner's backup: from stdin with `--key-stdin`, else typed at a terminal with no
 * echo. Never an argument (shell history and process lists), and never read from `.env`.
 */
async function keyFromBackup(opts: EncryptionOptions): Promise<string> {
  if (opts.keyStdin === true) return readKeyFromStream(process.stdin)
  if (!isInteractive()) {
    return fatalError("Pass the key from your backup on stdin with --key-stdin when not at a terminal.", [
      "For example: pbpaste | supatype keys encryption --enable --key-stdin",
    ])
  }
  plain(
    "\nBefore switching encryption on, confirm you hold a backup of DB_ENCRYPTION_KEY. Losing the key locks out\n" +
      "every password and MFA factor, and nothing can recover it.\n" +
      "Paste the key from your backup copy, not from .env. Nothing is shown as you type.",
  )
  return promptPassword("DB_ENCRYPTION_KEY from your backup")
}
