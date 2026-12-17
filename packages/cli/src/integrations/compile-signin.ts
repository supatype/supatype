import type { SignInSpec } from "@supatype/types"
import {
  asObject,
  durationSeconds,
  fail,
  onlyKeys,
  optionalString,
  readSettings,
  requireString,
  secretRef,
  stringList,
  valueOf,
  type Raw,
} from "./compile-values.js"

const SIGN_IN_KEYS = ["verify", "issuer", "audience", "tenant", "subject", "claims", "fixedClaims", "leeway", "sessionLifetime"] as const
const DEFAULT_LEEWAY = "30s"
const DEFAULT_SESSION_LIFETIME = "24h"
const CLAIM_PREFIX = "app_metadata."

function compileVerify(value: unknown, at: string): SignInSpec["verify"] {
  const verify = asObject(value, at)
  const alg = verify["alg"]
  if (alg === "HS256") {
    onlyKeys(verify, ["alg", "secret"], at)
    return { alg, secret: secretRef(verify["secret"], `${at}.secret`) }
  }
  if (alg === "RS256" || alg === "ES256") {
    onlyKeys(verify, ["alg", "jwksUrl"], at)
    return { alg, jwksUrl: requireString(verify, "jwksUrl", at) }
  }
  return fail(`${at}.alg`, `must be "HS256", "RS256" or "ES256", not ${JSON.stringify(alg)}`)
}

function compileSubject(value: unknown, at: string): string[] {
  if (typeof value === "string" && value.length > 0) return [value]
  return stringList(value, at)
}

/**
 * A claim lands in the user's app metadata, so a key anywhere else is refused. Shared by
 * `signIn.claims` and `connection.session.claims`.
 */
export function compileClaims(value: unknown, at: string): Record<string, string> {
  const claims = asObject(value, at)
  const out: Record<string, string> = {}
  for (const key of Object.keys(claims)) {
    if (!key.startsWith(CLAIM_PREFIX) || key.length === CLAIM_PREFIX.length) {
      fail(`${at}.${key}`, `a claim must be named "${CLAIM_PREFIX}<name>"; only app metadata can be set from a token`)
    }
    out[key] = requireString(claims, key, at)
  }
  return out
}

function claimsEntry(sign: Raw, at: string): Pick<SignInSpec, "claims"> {
  return sign["claims"] === undefined ? {} : { claims: compileClaims(sign["claims"], `${at}.claims`) }
}

/** Literal app metadata written on every sign-in; keys take the same app_metadata. rule as claims. */
function compileFixedClaims(value: unknown, at: string): Record<string, string> {
  const claims = asObject(value, at)
  const out: Record<string, string> = {}
  for (const key of Object.keys(claims)) {
    if (!key.startsWith(CLAIM_PREFIX) || key.length === CLAIM_PREFIX.length) {
      fail(`${at}.${key}`, `a fixed claim must be named "${CLAIM_PREFIX}<name>"; only app metadata can be set`)
    }
    out[key] = requireString(claims, key, at)
  }
  return out
}

function fixedClaimsEntry(sign: Raw, at: string): Pick<SignInSpec, "fixedClaims"> {
  return sign["fixedClaims"] === undefined ? {} : { fixedClaims: compileFixedClaims(sign["fixedClaims"], `${at}.fixedClaims`) }
}

function tenantEntry(sign: Raw, at: string): Pick<SignInSpec, "tenant"> {
  const tenant = optionalString(sign, "tenant", at)
  return tenant === undefined ? {} : { tenant }
}

/** `signIn`: defaults filled, durations in whole seconds, the secret as a reference. */
export function compileSignIn(value: unknown, at: string): SignInSpec {
  const sign = readSettings(value, at, SIGN_IN_KEYS)
  return {
    verify: compileVerify(sign["verify"], `${at}.verify`),
    issuer: requireString(sign, "issuer", at),
    audience: valueOf(sign["audience"], `${at}.audience`),
    ...tenantEntry(sign, at),
    subject: compileSubject(sign["subject"], `${at}.subject`),
    ...claimsEntry(sign, at),
    ...fixedClaimsEntry(sign, at),
    leewaySeconds: durationSeconds(sign["leeway"] ?? DEFAULT_LEEWAY, `${at}.leeway`),
    sessionLifetimeSeconds: durationSeconds(sign["sessionLifetime"] ?? DEFAULT_SESSION_LIFETIME, `${at}.sessionLifetime`),
  }
}
