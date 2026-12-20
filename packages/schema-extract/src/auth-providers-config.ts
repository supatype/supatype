/**
 * What `auth.providers` in supatype.config.ts may hold, and the checks that refuse the rest: the part
 * of the OAuth provider config the Supatype Cloud compile image shares with the CLI. Turning the
 * section into `SUPATYPE_EXTERNAL_<PROVIDER>_*` variables stays in the CLI (`auth-providers.ts`).
 */
import { AUTH_PROVIDER_NAMES, envReferenceName, type AuthProviderName, type EnvReference } from "@supatype/types"

/**
 * Every OAuth provider the auth server has, by the name `/auth/v1/authorize?provider=` takes. The
 * list lives in `@supatype/types`, shared with the Cloud control plane.
 */
export const AUTH_PROVIDERS = AUTH_PROVIDER_NAMES

export type { AuthProviderName, EnvReference }

export interface AuthProviderConfig {
  /** Default true: listing a provider is asking for it. False keeps the settings and turns it off. */
  enabled?: boolean
  /** The OAuth app's client id. Not a secret, so a literal is fine; `env("NAME")` works too. */
  clientId?: string
  /**
   * The OAuth app's client secret, as `env("NAME")` only: the config is committed, and the compose
   * file names the variable rather than holding the value. Omitted, the server reads
   * `SUPATYPE_EXTERNAL_<PROVIDER>_SECRET` from `.env`.
   */
  secret?: EnvReference
  /**
   * Where the provider sends the browser back. Default `<public API URL>/auth/v1/callback`, the auth
   * server's callback as the gateway exposes it. Register the same URL with the provider.
   */
  redirectUri?: string
  /** The provider's base URL, for self-hosted ones: GitHub Enterprise, GitLab, Keycloak, WorkOS. */
  url?: string
  /** Skip the OIDC nonce check (Apple and Google sign-in from native apps). */
  skipNonceCheck?: boolean
  /** Accept a user the provider returns without an email address. */
  emailOptional?: boolean
}

export type AuthProvidersConfig = Partial<Record<AuthProviderName, AuthProviderConfig>>

/** Build an `env(NAME)` reference. */
export function envReference(name: string): EnvReference {
  return `env(${name})`
}

export { envReferenceName }

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const STRING_FIELDS = ["clientId", "redirectUri", "url"] as const
const FLAG_FIELDS = ["enabled", "skipNonceCheck", "emailOptional"] as const
const KNOWN_FIELDS = new Set<string>([...STRING_FIELDS, ...FLAG_FIELDS, "secret"])

/**
 * Characters a literal may not carry: each value is written inside `"${KEY:-...}"` in the compose
 * file, where `$`, braces, a quote or a backslash would end the expression or the YAML string early.
 */
export const UNSAFE_LITERAL = /[$"{}\\\u0000-\u001f\u007f]/

/** `auth.providers`: known provider names, known fields, and values that render safely. */
export function validateAuthProviders(cfg: Record<string, unknown>, filename: string): void {
  const auth = cfg["auth"]
  if (auth === undefined) return
  if (!isPlainObject(auth)) throw new Error(`${filename}: auth must be an object`)
  const providers = auth["providers"]
  if (providers === undefined) return
  if (!isPlainObject(providers)) throw new Error(`${filename}: auth.providers must be an object keyed by provider`)

  const known = new Set<string>(AUTH_PROVIDERS)
  for (const [name, provider] of Object.entries(providers)) {
    if (!known.has(name)) {
      throw new Error(
        `${filename}: auth.providers.${name} is not a provider the auth server has. ` +
          `Use one of: ${AUTH_PROVIDERS.join(", ")}`,
      )
    }
    validateProvider(provider, `auth.providers.${name}`, filename)
  }
}

function validateProvider(provider: unknown, path: string, filename: string): void {
  if (!isPlainObject(provider)) throw new Error(`${filename}: ${path} must be an object`)
  const unknown = Object.keys(provider).filter((key) => !KNOWN_FIELDS.has(key))
  if (unknown.length > 0) {
    throw new Error(
      `${filename}: ${path} has unknown field(s) ${unknown.join(", ")}. ` +
        `Known fields: ${[...KNOWN_FIELDS].join(", ")}`,
    )
  }
  for (const field of FLAG_FIELDS) {
    const value = provider[field]
    if (value !== undefined && typeof value !== "boolean") throw new Error(`${filename}: ${path}.${field} must be true or false`)
  }
  for (const field of STRING_FIELDS) validateStringField(provider[field], `${path}.${field}`, filename)
  validateSecret(provider["secret"], `${path}.secret`, filename)
}

function validateStringField(value: unknown, path: string, filename: string): void {
  if (value === undefined) return
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${filename}: ${path} must be a non-empty string`)
  if (value.trim().startsWith("env(")) {
    validateEnvReference(value, path, filename)
    return
  }
  if (UNSAFE_LITERAL.test(value)) {
    throw new Error(
      `${filename}: ${path} cannot contain $, braces, quotes, backslashes or control characters ` +
        `(got ${JSON.stringify(value)}). Put an unusual value in .env and reference it with env("NAME").`,
    )
  }
  if (path.endsWith(".url") || path.endsWith(".redirectUri")) validateHttpUrl(value, path, filename)
}

function validateSecret(value: unknown, path: string, filename: string): void {
  if (value === undefined) return
  if (typeof value === "string" && value.trim().startsWith("env(")) {
    validateEnvReference(value, path, filename)
    return
  }
  throw new Error(
    `${filename}: ${path} must name an environment variable, not hold the secret: ` +
      `secret: env("GITHUB_SECRET"), with GITHUB_SECRET in .env. ` +
      "The config is committed, and the compose file is written from it.",
  )
}

function validateEnvReference(value: string, path: string, filename: string): void {
  if (envReferenceName(value) !== undefined) return
  throw new Error(
    `${filename}: ${path} ${JSON.stringify(value)} is not a valid env("NAME") reference: ` +
      "NAME must be a variable name (letters, digits and underscores, not starting with a digit)",
  )
}

export function validateHttpUrl(value: string, path: string, filename: string): void {
  let protocol: string
  try {
    protocol = new URL(value.trim()).protocol
  } catch {
    throw new Error(`${filename}: ${path} must be an absolute http(s) URL (got ${JSON.stringify(value)})`)
  }
  if (protocol !== "http:" && protocol !== "https:") {
    throw new Error(`${filename}: ${path} must be an http or https URL (got ${JSON.stringify(value)})`)
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
