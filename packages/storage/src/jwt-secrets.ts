/**
 * The project's JWT secret and, for a bounded window after a rotation, the one it replaced.
 *
 * `JWT_SECRET` is the current secret. `JWT_SECRET_PREVIOUS` is "<unix expiry>:<old secret>". Until that
 * instant a token signed with either verifies; from it only the current secret does, so no job has to
 * remove the old one for it to stop working. Nothing is ever signed with the previous secret. A value
 * that does not parse is ignored, never guessed at. The supatype server reads the same value the same way.
 */

export interface JwtSecrets {
  current: string
  /** The replaced secret, or null when there is none or its value did not parse. */
  previous: string | null
  /** When `previous` stops verifying, in epoch milliseconds. */
  previousExpiresAtMs: number
}

/** What a verifier is given: one secret, or the current secret with a previous one on a clock. */
export type SecretInput = string | JwtSecrets

/** The secrets named by the two environment values. */
export function parseJwtSecrets(current: string, previousSpec: string | undefined): JwtSecrets {
  const none: JwtSecrets = { current, previous: null, previousExpiresAtMs: 0 }
  const spec = (previousSpec ?? "").trim()
  const colon = spec.indexOf(":")
  if (colon <= 0) return none
  const expiry = spec.slice(0, colon)
  const previous = spec.slice(colon + 1)
  if (previous === "" || !/^\d+$/.test(expiry)) return none
  return { current, previous, previousExpiresAtMs: Number(expiry) * 1000 }
}

/** The secrets a token may verify under at `nowMs`: the current one, then the previous while its window is open. */
export function acceptedSecrets(input: SecretInput, nowMs: number = Date.now()): string[] {
  if (typeof input === "string") return input === "" ? [] : [input]
  if (input.current === "") return []
  if (input.previous !== null && nowMs < input.previousExpiresAtMs) return [input.current, input.previous]
  return [input.current]
}
