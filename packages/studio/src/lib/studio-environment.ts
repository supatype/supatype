import type { SupatypeClient } from "@supatype/client"

/**
 * Which data plane a raw request is about. Cloud's proxy and control plane read
 * `X-Supatype-Environment` and act on production without it. The client's own calls carry it
 * already; Studio's raw fetches do not, so they take it from here.
 */
const ENVIRONMENT_HEADER = "X-Supatype-Environment"

/** The environment each admin client is open on. A self-host client has none. */
const environments = new WeakMap<SupatypeClient, string>()

/**
 * Record what the host says `client` is open on, so the header builders that take a client can send
 * it. A host that changes environment hands Studio a new client, as Cloud does: a request already
 * made as the old one keeps the old environment.
 */
export function bindEnvironment(client: SupatypeClient, environment: string | undefined): void {
  if (environment === undefined) environments.delete(client)
  else environments.set(client, environment)
}

/** The header naming `environment`, or nothing on a self-host Studio, whose stack is one environment. */
export function headerForEnvironment(environment: string | undefined): Record<string, string> {
  return environment === undefined ? {} : { [ENVIRONMENT_HEADER]: environment }
}

/** The environment header for a request made as `client`. */
export function environmentHeaders(client: SupatypeClient): Record<string, string> {
  return headerForEnvironment(environments.get(client))
}
