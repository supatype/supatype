import type { SupatypeClient } from "@supatype/client"
import type { ProjectConnection } from "../hooks/useConnection.js"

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

/** The public API of the environment each admin client is open on, for links that carry no header. */
const publicApis = new WeakMap<SupatypeClient, ProjectConnection>()

/** Record the open environment's public API, as the host's `connection` gives it. A self-host client has none. */
export function bindPublicApi(client: SupatypeClient, api: ProjectConnection | undefined): void {
  if (api?.apiUrl === undefined || api.apiUrl === "") publicApis.delete(client)
  else publicApis.set(client, api)
}

/** The public API to link to for `client`, or nothing where the client's own address is the one to use. */
export function publicApiOf(client: SupatypeClient): ProjectConnection | undefined {
  return publicApis.get(client)
}

/** The header naming `environment`, or nothing on a self-host Studio, whose stack is one environment. */
export function headerForEnvironment(environment: string | undefined): Record<string, string> {
  return environment === undefined ? {} : { [ENVIRONMENT_HEADER]: environment }
}

/** The environment header for a request made as `client`. */
export function environmentHeaders(client: SupatypeClient): Record<string, string> {
  return headerForEnvironment(environments.get(client))
}
