import jwt, { type JwtPayload } from "jsonwebtoken"
import { acceptedSecrets, type SecretInput } from "./jwt-secrets.js"
import { hasReservedClaim } from "./reserved-claims.js"

export interface JwtClaims {
  /** Absent from a key that names no user, such as the anon and service-role keys. */
  sub?: string | undefined
  /** Absent from a token that names none: every reader falls back to `authenticated`. */
  role?: string | undefined
  aud?: string | string[] | undefined
  exp?: number | undefined
  iat?: number | undefined
  [key: string]: unknown
}

/**
 * A verified payload's claims, or null when `role` is there and is not a string, or a reserved claim
 * is present.
 */
function claimsOf(payload: JwtPayload): JwtClaims | null {
  const role: unknown = payload["role"]
  if (role !== undefined && typeof role !== "string") return null
  if (hasReservedClaim(payload)) return null
  return { ...payload, role }
}

/**
 * Verify and decode a JWT token. Returns the decoded claims or null if invalid.
 *
 * Every token realtime reads comes through here (socket URL, header, `auth` message and admin API),
 * so what is refused here is refused on all of them.
 *
 * Given a {@link JwtSecrets}, a token signed with the previous secret verifies until its window closes.
 * `nowMs` is the clock that window is read against.
 */
export function verifyToken(token: string, secret: SecretInput, nowMs: number = Date.now()): JwtClaims | null {
  for (const candidate of acceptedSecrets(secret, nowMs)) {
    try {
      const decoded = jwt.verify(token, candidate)
      if (typeof decoded === "string") return null
      return claimsOf(decoded)
    } catch {
      // Not signed with this secret: try the next.
    }
  }
  return null
}
