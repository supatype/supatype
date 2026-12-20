/**
 * What `@supatype/cli` gives a `supatype.config.ts` at runtime, for the compile image, which does not
 * ship the CLI. The compile writes a package named `@supatype/cli` that re-exports this file, so a
 * config that imports `defineConfig`, `defineIntegration` or `env` reads the same as it does under the
 * CLI. Types only come from `@supatype/*` packages, which the evaluation erases.
 */
import { envReference } from "./auth-providers-config.js"

/** Identity helper: gives a config its types and nothing else. */
export function defineConfig<T>(config: T): T {
  return config
}

/** Identity helper for an integration definition. */
export function defineIntegration<T>(definition: T): T {
  return definition
}

/** A config value read from the environment when the stack starts: the `env(NAME)` reference, not the value. */
export const env = envReference
