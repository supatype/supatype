/**
 * OAuth providers from `auth.providers` in supatype.config.ts.
 *
 * The auth server reads each provider from `SUPATYPE_EXTERNAL_<PROVIDER>_*` variables, which used to
 * be the only way to configure one: by hand, in `.env`, and with nothing to say that the redirect URI
 * the server insists on has to be `<public API URL>/auth/v1/callback` behind the gateway. This module
 * turns the config section into those variables for the compose stack and for native dev.
 *
 * Precedence: a `SUPATYPE_EXTERNAL_*` value already in `.env` (or the shell) wins over the config, as
 * `.env` wins over config everywhere else the two overlap (`${KEY:-default}` in the compose file,
 * `.env` spread last in native dev). Projects configured through `.env` alone keep working unchanged.
 */
import { readEnvFile } from "./env-file.js"
import { AUTH_CALLBACK_PATH, type AuthProviderName } from "@supatype/types"
import { AUTH_PROVIDERS, envReferenceName, type AuthProviderConfig } from "@supatype/schema-extract/auth-providers-config"
import type { SupatypeProjectConfig } from "./project-config.js"

export {
  AUTH_PROVIDERS,
  UNSAFE_LITERAL,
  envReference,
  envReferenceName,
  isPlainObject,
  validateAuthProviders,
  validateHttpUrl,
  type AuthProviderConfig,
  type AuthProviderName,
  type AuthProvidersConfig,
  type EnvReference,
} from "@supatype/schema-extract/auth-providers-config"

export { AUTH_CALLBACK_PATH }

/** One `SUPATYPE_EXTERNAL_<PROVIDER>_<suffix>` variable, from a literal or from another variable. */
type ProviderSetting = { suffix: string; literal: string } | { suffix: string; env: string }

function stringSetting(suffix: string, value: string | undefined): ProviderSetting[] {
  if (value === undefined) return []
  const env = envReferenceName(value)
  return [env !== undefined ? { suffix, env } : { suffix, literal: value.trim() }]
}

function flagSetting(suffix: string, value: boolean | undefined): ProviderSetting[] {
  return value === undefined ? [] : [{ suffix, literal: String(value) }]
}

/** Everything a provider sets. The redirect URI defaults to the callback under `apiUrl`. */
function providerSettings(provider: AuthProviderConfig, apiUrl: string): ProviderSetting[] {
  const redirect = stringSetting("REDIRECT_URI", provider.redirectUri)
  return [
    { suffix: "ENABLED", literal: String(provider.enabled ?? true) },
    ...stringSetting("CLIENT_ID", provider.clientId),
    ...stringSetting("SECRET", provider.secret),
    ...stringSetting("URL", provider.url),
    ...flagSetting("SKIP_NONCE_CHECK", provider.skipNonceCheck),
    ...flagSetting("EMAIL_OPTIONAL", provider.emailOptional),
    ...(redirect.length > 0 ? redirect : [{ suffix: "REDIRECT_URI", literal: `${apiUrl}${AUTH_CALLBACK_PATH}` }]),
  ]
}

function envPrefix(name: string): string {
  return `SUPATYPE_EXTERNAL_${name.toUpperCase()}_`
}

/** The configured providers, in a stable order. */
function configuredProviders(config: SupatypeProjectConfig): [AuthProviderName, AuthProviderConfig][] {
  const providers = config.auth?.providers ?? {}
  return AUTH_PROVIDERS.flatMap((name) => {
    const provider = providers[name]
    return provider === undefined ? [] : [[name, provider] as [AuthProviderName, AuthProviderConfig]]
  })
}

/** Every configured provider's settings, each with the full variable name the server reads. */
function providerVariables(config: SupatypeProjectConfig, apiUrl: string): { key: string; setting: ProviderSetting }[] {
  return configuredProviders(config).flatMap(([name, provider]) =>
    providerSettings(provider, apiUrl).map((setting) => ({ key: `${envPrefix(name)}${setting.suffix}`, setting })),
  )
}

/**
 * The server service's `environment:` lines for the configured providers, for the compose file.
 *
 * Each is `${KEY:-<from config>}`, so a value in `.env` still wins. A secret is the name of the
 * variable holding it, never the value. `publicApiUrl` is the compose expression for the gateway's
 * public URL, which the default redirect URI hangs off.
 */
export function composeAuthProviderEnv(config: SupatypeProjectConfig, publicApiUrl: string): string {
  const variables = providerVariables(config, publicApiUrl)
  if (variables.length === 0) return ""
  const header =
    "      # auth.providers from supatype.config.ts. A value in .env wins over each default, and a\n" +
    "      # secret is only ever the name of the variable that holds it.\n"
  const lines = variables.map(({ key, setting }) => {
    const fallback = "env" in setting ? `\${${setting.env}:-}` : setting.literal
    return `      ${key}: "\${${key}:-${fallback}}"\n`
  })
  return header + lines.join("")
}

/**
 * The configured providers as the native dev server's environment.
 *
 * A reference is resolved from `environment` (the shell and `.env`); one that is not set is left out,
 * so `.env`'s own `SUPATYPE_EXTERNAL_*` value, spread after this, can still supply it.
 */
export function nativeAuthProviderEnv(
  config: SupatypeProjectConfig,
  serverUrl: string,
  environment: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const { key, setting } of providerVariables(config, serverUrl)) {
    const value = "env" in setting ? environment[setting.env] : setting.literal
    if (value !== undefined && value !== "") out[key] = value
  }
  return out
}

/**
 * One line per enabled provider whose secret is not available, for `dev` to warn about.
 *
 * The secret can come from the variable the config names or from `.env`'s own
 * `SUPATYPE_EXTERNAL_<PROVIDER>_SECRET`; with neither, sign-in with that provider fails at the server.
 */
export function missingAuthProviderSecrets(
  config: SupatypeProjectConfig,
  environment: Readonly<Record<string, string | undefined>>,
): string[] {
  const has = (key: string): boolean => (environment[key] ?? "") !== ""
  return configuredProviders(config).flatMap(([name, provider]) => {
    if (provider.enabled === false || has(`${envPrefix(name)}SECRET`)) return []
    const named = provider.secret !== undefined ? envReferenceName(provider.secret) : undefined
    if (named !== undefined && has(named)) return []
    const where = named !== undefined ? `${named} (auth.providers.${name}.secret)` : `${envPrefix(name)}SECRET`
    return [`auth.providers.${name}: ${where} is not set in .env or the environment, so sign-in with ${name} will fail`]
  })
}

/** Print {@link missingAuthProviderSecrets}, once per `dev` start or compose render. */
export function warnMissingAuthProviderSecrets(
  config: SupatypeProjectConfig,
  environment: Readonly<Record<string, string | undefined>>,
): void {
  for (const line of missingAuthProviderSecrets(config, environment)) console.warn(`[supatype] ${line}`)
}