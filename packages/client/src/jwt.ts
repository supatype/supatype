import { isJsonObject } from "./json.js"

/**
 * The claims in a JWT's payload segment, read without verifying the signature: for `exp`, `role`,
 * `sub` and `aal` on the client's own token. Null when the segment is not base64url-encoded JSON of
 * an object.
 *
 * One decoder for the five places that read a claim. A JWT's segments are base64url, and four of the
 * five passed the segment straight to `atob`, which takes only the standard alphabet: a payload
 * whose encoding contains `-` or `_` (one carrying `>`, `?` or `~`, or any non-ASCII text such as an
 * accented name in the user's metadata) threw, and the claim read as absent.
 */
export function decodeJwtPayload(segment: string): Record<string, unknown> | null {
  try {
    // `atob` answers one character per byte, so the bytes are read back as the UTF-8 the claims were written in.
    const claims: unknown = JSON.parse(new TextDecoder().decode(base64urlBytes(segment)))
    return isJsonObject(claims) ? claims : null
  } catch {
    return null
  }
}

/** The bytes of a base64url segment, decoded with `atob`, which browsers, Node, Deno and Bun all have. */
export function base64urlBytes(segment: string): Uint8Array<ArrayBuffer> {
  const base64 = segment.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(segment.length / 4) * 4, "=")
  return Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0))
}

/** The `role` claim of a JWT, or null when the token is not one or names no role. */
export function jwtRole(token: string): string | null {
  const parts = token.split(".")
  if (parts.length !== 3) return null
  const role = decodeJwtPayload(parts[1] ?? "")?.["role"]
  return typeof role === "string" ? role : null
}

/** The role of the bearer token in `headers`, whichever case the header is named in, or null. */
export function bearerRole(headers: Record<string, string>): string | null {
  const auth = headers["Authorization"] ?? headers["authorization"]
  return auth?.startsWith("Bearer ") === true ? jwtRole(auth.slice("Bearer ".length)) : null
}
