import { createHmac } from "node:crypto"
import type { IncomingMessage } from "node:http"
import { config } from "./env.js"
import { acceptedSecrets, parseJwtSecrets } from "./jwt-secrets.js"
import { isJsonObject, isNumber, isShape, isString, isUnknown, optional, type FromShape } from "./json.js"

const JWT_PAYLOAD = {
  /** Absent on the anon key, which is a JWT with a role and no subject. */
  sub: optional(isString),
  role: isString,
  aud: optional(isUnknown),
  exp: optional(isNumber),
  iat: optional(isNumber),
  app_metadata: optional(isJsonObject),
  user_metadata: optional(isJsonObject),
} as const

/** The claims storage reads: a token that has them with other types is not one it accepts. */
export type JwtPayload = FromShape<typeof JWT_PAYLOAD>

const isJwtPayload = isShape(JWT_PAYLOAD)

/** The secrets a token verifies under: the current one, and the previous while a rotation's window is open. */
const secrets = (nowMs: number): string[] => acceptedSecrets(parseJwtSecrets(config.jwtSecret, config.jwtSecretPrevious), nowMs)

/**
 * Decode and verify a HS256 JWT. Returns null if invalid. `nowMs` is the clock a rotation's overlap
 * window is read against; the token's own expiry is read against the real one.
 */
export function verifyJwt(token: string, nowMs: number = Date.now()): JwtPayload | null {
  const parts = token.split(".")
  if (parts.length !== 3) return null

  const [header = "", payload = "", sig = ""] = parts

  // Verify signature
  const signed = secrets(nowMs).some(
    (secret) => createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url") === sig,
  )
  if (!signed) return null

  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))
    if (!isJwtPayload(decoded)) return null

    // Check expiry
    if (decoded.exp !== undefined && decoded.exp < Math.floor(Date.now() / 1000)) {
      return null
    }

    return decoded
  } catch {
    return null
  }
}

/** Extract JWT from Authorization header or apikey query param. */
export function extractToken(req: IncomingMessage): string | null {
  const auth = req.headers["authorization"]
  if (auth?.startsWith("Bearer ")) return auth.slice(7)

  const apikey = req.headers["apikey"]
  if (typeof apikey === "string" && apikey.length > 0) return apikey

  return null
}

/** Authenticate a request. Returns the payload or null for anonymous. */
export function authenticate(req: IncomingMessage): JwtPayload | null {
  const token = extractToken(req)
  if (token === null) return null
  return verifyJwt(token)
}

/** Check if the JWT has service_role. */
export function isServiceRole(jwt: JwtPayload | null): boolean {
  return jwt?.role === "service_role"
}
