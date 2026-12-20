/**
 * Proving an access token belongs to a signed-in user before any SQL runs as them.
 *
 * Function code holds the caller's token but never the secret it was signed with: the functions
 * worker removes that secret from the environment. So the token is checked by the project itself:
 *
 * - When the project signs with an asymmetric key, the signature is checked here against the
 *   project's published keys (`/auth/v1/.well-known/jwks.json`), fetched once and kept ten minutes.
 * - Otherwise, which is the default, the token is sent to `/auth/v1/user`. The auth server answers
 *   200 only for a valid token of a session that is still signed in.
 *
 * Only a token whose role is `authenticated` passes. Postgres would switch to any role the token
 * named, and the API issues other roles only to keys, never to a user.
 */
import { base64urlBytes, decodeJwtPayload, isJsonObject } from "@supatype/client/internal"
import { InvalidUserTokenError } from "./errors.js"

/** The claims of a token the project vouched for. */
export type VerifiedClaims = Readonly<Record<string, unknown>> & { readonly role: "authenticated"; readonly sub: string }

/** Where the project answers, and how to reach it. */
export interface AuthEndpoint {
  readonly url: string
  readonly anonKey: string
  readonly fetch: typeof fetch
}

const JWKS_TTL_MS = 10 * 60 * 1000
/** How long keys that could not be fetched stay unfetched, so an outage is not asked about on every call. */
const JWKS_RETRY_MS = 30 * 1000

/** How each asymmetric `alg` imports its key and checks a signature with it. */
const ALGORITHMS: Readonly<Record<string, { readonly key: RsaHashedImportParams | EcKeyImportParams; readonly verify: AlgorithmIdentifier | EcdsaParams }>> = {
  RS256: { key: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, verify: "RSASSA-PKCS1-v1_5" },
  ES256: { key: { name: "ECDSA", namedCurve: "P-256" }, verify: { name: "ECDSA", hash: "SHA-256" } },
}

interface DecodedToken {
  readonly header: Record<string, unknown>
  readonly claims: Record<string, unknown>
  readonly signed: Uint8Array<ArrayBuffer>
  readonly signature: Uint8Array<ArrayBuffer>
}

function decode(token: string): DecodedToken {
  const [header, payload, signature, extra] = token.split(".")
  if (header === undefined || payload === undefined || signature === undefined || extra !== undefined) {
    throw new InvalidUserTokenError("The access token is not a JWT")
  }
  const headerJson = decodeJwtPayload(header)
  const claims = decodeJwtPayload(payload)
  if (headerJson === null || claims === null) throw new InvalidUserTokenError("The access token is not a JWT")
  return { header: headerJson, claims, signed: new TextEncoder().encode(`${header}.${payload}`), signature: base64urlBytes(signature) }
}

/** The published keys, cached per project address. Concurrent callers share one fetch. */
const jwksCache = new Map<string, { readonly keys: Promise<readonly JsonWebKey[]>; readonly until: number }>()

/** The keys at the project's JWKS address, or none when they cannot be had. */
async function fetchKeys(endpoint: AuthEndpoint): Promise<readonly JsonWebKey[]> {
  try {
    const res = await endpoint.fetch(`${endpoint.url}/auth/v1/.well-known/jwks.json`, { headers: { apikey: endpoint.anonKey } })
    const body: unknown = await res.json()
    return res.ok && isJsonObject(body) && Array.isArray(body["keys"]) ? body["keys"].filter(isJsonObject) : []
  } catch {
    // Unreachable keys mean asking the auth server instead, which is never weaker.
    return []
  }
}

function publishedKeys(endpoint: AuthEndpoint): Promise<readonly JsonWebKey[]> {
  const cached = jwksCache.get(endpoint.url)
  if (cached !== undefined && Date.now() < cached.until) return cached.keys
  const keys = fetchKeys(endpoint)
  jwksCache.set(endpoint.url, { keys, until: Date.now() + JWKS_TTL_MS })
  void keys.then((found) => {
    if (found.length === 0) jwksCache.set(endpoint.url, { keys, until: Date.now() + JWKS_RETRY_MS })
  })
  return keys
}

/** Whether the signature checks out against a published key, or null when no published key applies. */
async function signatureValid(endpoint: AuthEndpoint, token: DecodedToken): Promise<boolean | null> {
  const alg = token.header["alg"]
  const algorithm = typeof alg === "string" ? ALGORITHMS[alg] : undefined
  if (algorithm === undefined) return null
  const key = (await publishedKeys(endpoint)).find((candidate) => isJsonObject(candidate) && candidate["kid"] === token.header["kid"])
  if (key === undefined) return null
  const imported = await crypto.subtle.importKey("jwk", key, algorithm.key, false, ["verify"])
  return crypto.subtle.verify(algorithm.verify, imported, token.signature, token.signed)
}

function currentlyValid(claims: Record<string, unknown>): boolean {
  const now = Math.floor(Date.now() / 1000)
  const exp = claims["exp"]
  const nbf = claims["nbf"]
  return typeof exp === "number" && exp > now && (typeof nbf !== "number" || nbf <= now)
}

/** Whether the auth server accepts `token` as a signed-in user's. */
async function authServerAccepts(endpoint: AuthEndpoint, token: string): Promise<boolean> {
  const res = await endpoint.fetch(`${endpoint.url}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: endpoint.anonKey },
  })
  // Read to the end, so the connection goes back to the agent's pool.
  await res.arrayBuffer().catch(() => undefined)
  return res.ok
}

/**
 * The claims of `token`, once the project has vouched for it.
 *
 * @throws {InvalidUserTokenError} for a token that is malformed, expired, signed out, forged, or not a user's.
 */
export async function verifyUserToken(endpoint: AuthEndpoint, token: string): Promise<VerifiedClaims> {
  const decoded = decode(token)
  const { claims } = decoded
  if (claims["role"] !== "authenticated" || typeof claims["sub"] !== "string") {
    throw new InvalidUserTokenError(`asUser takes a signed-in user's access token, and this token's role is ${String(claims["role"])}`, 403)
  }
  const local = await signatureValid(endpoint, decoded)
  const accepted = local === null ? await authServerAccepts(endpoint, token) : local && currentlyValid(claims)
  if (!accepted) throw new InvalidUserTokenError("The access token was refused: it is expired, signed out, or not signed by this project")
  return { ...claims, role: "authenticated", sub: claims["sub"] }
}

/** Forget the cached published keys. For tests, and after a key rotation. */
export function forgetPublishedKeys(): void {
  jwksCache.clear()
}
