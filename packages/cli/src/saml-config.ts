/**
 * SAML single sign-on from `auth.sso.saml` in supatype.config.ts.
 *
 * The auth server has a full SAML service provider, switched on by `SUPATYPE_SAML_*` variables that
 * nothing used to set. This module turns the config section into those variables for the compose
 * stack and for native dev, and keeps the service provider's signing key in `.env`.
 *
 * The key is a secret, so it is never in the config or the compose file: compose names the variable
 * and requires it, as it does the control plane secret. It is generated once and never replaced,
 * because every identity provider that trusts the SP's certificate stops trusting it when the key
 * changes. Rotation is a second key beside it (`supatype sso rotate-key`).
 *
 * Precedence is the same as `auth.providers`: a `SUPATYPE_SAML_*` value in `.env` wins over the config.
 */
import { generateKeyPairSync } from "node:crypto"
import { hasEnvValue, readEnvFile, upsertEnvFile } from "./env-file.js"
import type { SupatypeProjectConfig } from "./project-config.js"
import { SAML_NEXT_PRIVATE_KEY_ENV, SAML_PRIVATE_KEY_ENV, type AuthSamlConfig } from "@supatype/schema-extract/saml-config-validate"

export {
  SAML_NEXT_PRIVATE_KEY_ENV,
  SAML_PRIVATE_KEY_ENV,
  validateAuthSso,
  type AuthSamlConfig,
  type AuthSsoConfig,
} from "@supatype/schema-extract/saml-config-validate"


/** Where the gateway serves the auth server's routes, under the public API URL. */
export const AUTH_ROUTES_PATH = "/auth/v1"

/** Whether the project turned SAML on. */
export function samlEnabled(config: SupatypeProjectConfig): boolean {
  return config.auth?.sso?.saml?.enabled === true
}

/**
 * A new signing key, as the server reads it: RSA 2048 with exponent 65537, PKCS#1 DER, standard
 * base64 (`internal/conf/saml.go`).
 */
export function generateSamlPrivateKey(): string {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicExponent: 0x10001,
    privateKeyEncoding: { type: "pkcs1", format: "der" },
    publicKeyEncoding: { type: "pkcs1", format: "der" },
  })
  return privateKey.toString("base64")
}

/**
 * Generate the signing key into `.env` when SAML is on and the project has none. Written once and
 * then left alone, whatever it holds. Returns whether it wrote one. The value is never printed.
 */
export function ensureSamlPrivateKey(cwd: string, config: SupatypeProjectConfig): boolean {
  if (!samlEnabled(config) || hasEnvValue(cwd, SAML_PRIVATE_KEY_ENV)) return false
  upsertEnvFile(cwd, { [SAML_PRIVATE_KEY_ENV]: generateSamlPrivateKey() })
  return true
}

/** `auth.sso.saml` when SAML is on. */
function enabledSaml(config: SupatypeProjectConfig): AuthSamlConfig | undefined {
  const saml = config.auth?.sso?.saml
  return saml?.enabled === true ? saml : undefined
}

/** The settings `auth.sso.saml` states, as the variables the server reads. Not the key. */
function samlSettings(saml: AuthSamlConfig): Record<string, string> {
  return {
    SUPATYPE_SAML_ENABLED: "true",
    ...(saml.allowEncryptedAssertions !== undefined && {
      SUPATYPE_SAML_ALLOW_ENCRYPTED_ASSERTIONS: String(saml.allowEncryptedAssertions),
    }),
    ...(saml.relayStateValidity !== undefined && {
      SUPATYPE_SAML_RELAY_STATE_VALIDITY_PERIOD: `${saml.relayStateValidity}s`,
    }),
    ...(saml.rateLimitAssertion !== undefined && { SUPATYPE_SAML_RATE_LIMIT_ASSERTION: String(saml.rateLimitAssertion) }),
  }
}

/**
 * The server service's `environment:` lines for SAML, for the compose file. Nothing while SAML is
 * off. `publicApiUrl` is the compose expression for the gateway's public URL.
 */
export function composeSamlEnv(config: SupatypeProjectConfig, publicApiUrl: string): string {
  const saml = enabledSaml(config)
  if (saml === undefined) return ""
  const externalUrl = saml.externalUrl?.trim() ?? `${publicApiUrl}${AUTH_ROUTES_PATH}`
  const settings = { ...samlSettings(saml), SUPATYPE_SAML_EXTERNAL_URL: externalUrl }
  const lines = Object.entries(settings).map(([key, value]) => `      ${key}: "\${${key}:-${value}}"\n`)
  return (
    "      # auth.sso.saml from supatype.config.ts. A value in .env wins over each default. The signing\n" +
    "      # key is required from .env and never written here; the next key is set during a rotation.\n" +
    lines.join("") +
    `      ${SAML_PRIVATE_KEY_ENV}: "\${${SAML_PRIVATE_KEY_ENV}:?${SAML_PRIVATE_KEY_ENV} is missing from .env}"\n` +
    `      ${SAML_NEXT_PRIVATE_KEY_ENV}: "\${${SAML_NEXT_PRIVATE_KEY_ENV}:-}"\n`
  )
}

/**
 * SAML as the native dev server's environment, the key generated into `.env` first when it has none.
 * Nothing while SAML is off. Spread before `.env`, so a `SUPATYPE_SAML_*` value there still wins.
 * The external URL is left to the server unless stated: natively its API URL already ends in `/auth/v1`.
 */
export function nativeSamlEnv(cwd: string, config: SupatypeProjectConfig): Record<string, string> {
  const saml = enabledSaml(config)
  if (saml === undefined) return {}
  ensureSamlPrivateKey(cwd, config)
  const env = readEnvFile(cwd)
  const externalUrl = saml.externalUrl?.trim()
  return {
    ...samlSettings(saml),
    ...(externalUrl !== undefined && { SUPATYPE_SAML_EXTERNAL_URL: externalUrl }),
    ...keyEnv(env, SAML_PRIVATE_KEY_ENV),
    ...keyEnv(env, SAML_NEXT_PRIVATE_KEY_ENV),
  }
}

function keyEnv(env: Readonly<Record<string, string>>, name: string): Record<string, string> {
  const value = env[name] ?? ""
  return value === "" ? {} : { [name]: value }
}