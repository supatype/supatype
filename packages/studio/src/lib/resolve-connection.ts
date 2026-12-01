import type { ProjectConnection } from "../hooks/useConnection.js"
import { injectedRuntimeConfig } from "./runtime-config.js"

/**
 * What a snippet prints for the API URL and anon key. A value the page does not have is a
 * placeholder, and `resolved` is false so the env file says so rather than passing it off as real.
 */
export interface ResolvedConnection {
  url: string
  anonKey: string
  resolved: boolean
}

export const URL_PLACEHOLDER = "YOUR_SUPATYPE_URL"
export const KEY_PLACEHOLDER = "YOUR_SUPATYPE_ANON_KEY"

/**
 * The host's connection first, then what a self-host Studio was injected with, then placeholders.
 * The injected service role key is read only to be refused: a key equal to it is never printed.
 */
export function resolveConnection(given: ProjectConnection | undefined): ResolvedConnection {
  const injected = injectedRuntimeConfig()
  const pick = (value: string | undefined): string | undefined =>
    value !== undefined && value !== "" && value !== injected.serviceRoleKey ? value : undefined
  const url = pick(given?.apiUrl) ?? pick(injected.url)
  const anonKey = pick(given?.anonKey) ?? pick(injected.anonKey)
  return {
    url: url ?? URL_PLACEHOLDER,
    anonKey: anonKey ?? KEY_PLACEHOLDER,
    resolved: url !== undefined && anonKey !== undefined,
  }
}
