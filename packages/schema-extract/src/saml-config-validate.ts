/**
 * What `auth.sso.saml` in supatype.config.ts may hold, and the checks that refuse the rest. The
 * CLI's SAML handling (`saml-config.ts`: the signing key in `.env`, the variables) builds on this.
 */
import { UNSAFE_LITERAL, isPlainObject, validateHttpUrl } from "./auth-providers-config.js"

/** `auth.sso.saml`: the switch for the server's SAML service provider and its settings. */
export interface AuthSamlConfig {
  /** Turns SAML on. The signing key is generated into `.env` the first time it is true. */
  enabled: boolean
  /** Accept encrypted assertions, and advertise the key for encryption in the SP metadata. */
  allowEncryptedAssertions?: boolean
  /** How long an SP-initiated sign-in may take at the identity provider, in seconds. Server default 120. */
  relayStateValidity?: number
  /** Assertions the ACS accepts from one client every 5 minutes. Server default 15. */
  rateLimitAssertion?: number
  /**
   * The service provider's base URL, under which `/sso/saml/metadata` and `/sso/saml/acs` are
   * served. Default: the public API URL plus `/auth/v1`, where the gateway serves the auth routes.
   */
  externalUrl?: string
}

/** `auth.sso`: single sign-on with enterprise identity providers. */
export interface AuthSsoConfig {
  saml?: AuthSamlConfig
}

/** The variable holding the service provider's signing key: standard base64 of PKCS#1 DER. */
export const SAML_PRIVATE_KEY_ENV = "SUPATYPE_SAML_PRIVATE_KEY"

/** The key that replaces it at the next rotation, published beside it while IdPs switch over. */
export const SAML_NEXT_PRIVATE_KEY_ENV = "SUPATYPE_SAML_NEXT_PRIVATE_KEY"

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const SAML_FIELDS = ["enabled", "allowEncryptedAssertions", "relayStateValidity", "rateLimitAssertion", "externalUrl"]

/** Fields someone might reach for to put the key in the config, each refused with where it goes. */
const KEY_FIELDS: Readonly<Record<string, string>> = {
  privateKey: SAML_PRIVATE_KEY_ENV,
  nextPrivateKey: SAML_NEXT_PRIVATE_KEY_ENV,
}

/** `auth.sso`: only `saml`, with known fields and values that render safely. */
export function validateAuthSso(cfg: Record<string, unknown>, filename: string): void {
  const auth = cfg["auth"]
  if (!isPlainObject(auth) || auth["sso"] === undefined) return
  const sso = auth["sso"]
  if (!isPlainObject(sso)) throw new Error(`${filename}: auth.sso must be an object`)
  refuseUnknown(sso, ["saml"], "auth.sso", filename)
  const saml = sso["saml"]
  if (saml === undefined) return
  if (!isPlainObject(saml)) throw new Error(`${filename}: auth.sso.saml must be an object`)
  refuseKeyFields(saml, filename)
  refuseUnknown(saml, SAML_FIELDS, "auth.sso.saml", filename)
  validateSamlValues(saml, filename)
}

function refuseUnknown(section: Record<string, unknown>, known: readonly string[], path: string, filename: string): void {
  const unknown = Object.keys(section).filter((key) => !known.includes(key))
  if (unknown.length === 0) return
  throw new Error(`${filename}: ${path} has unknown field(s) ${unknown.join(", ")}. Known fields: ${known.join(", ")}`)
}

function refuseKeyFields(saml: Record<string, unknown>, filename: string): void {
  const field = Object.keys(KEY_FIELDS).find((key) => key in saml)
  if (field === undefined) return
  throw new Error(
    `${filename}: auth.sso.saml.${field} cannot be set in the config: the signing key is a secret, and the ` +
      `config is committed. It is ${KEY_FIELDS[field]} in .env, which the CLI generates when SAML is turned on.`,
  )
}

function validateSamlValues(saml: Record<string, unknown>, filename: string): void {
  for (const field of ["enabled", "allowEncryptedAssertions"]) {
    const value = saml[field]
    if ((field === "enabled" || value !== undefined) && typeof value !== "boolean") {
      throw new Error(`${filename}: auth.sso.saml.${field} must be true or false`)
    }
  }
  const validity = saml["relayStateValidity"]
  if (validity !== undefined && !(Number.isInteger(validity) && typeof validity === "number" && validity > 0)) {
    throw new Error(`${filename}: auth.sso.saml.relayStateValidity must be a whole number of seconds above 0`)
  }
  const rate = saml["rateLimitAssertion"]
  if (rate !== undefined && !(typeof rate === "number" && Number.isFinite(rate) && rate > 0)) {
    throw new Error(`${filename}: auth.sso.saml.rateLimitAssertion must be a number above 0 (assertions per 5 minutes)`)
  }
  validateExternalUrl(saml["externalUrl"], filename)
}

function validateExternalUrl(value: unknown, filename: string): void {
  if (value === undefined) return
  const path = "auth.sso.saml.externalUrl"
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${filename}: ${path} must be a non-empty string`)
  if (UNSAFE_LITERAL.test(value)) {
    throw new Error(`${filename}: ${path} cannot contain $, braces, quotes, backslashes or control characters`)
  }
  validateHttpUrl(value, path, filename)
}
