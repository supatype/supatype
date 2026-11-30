import type { SupatypeClient } from "@supatype/client"
import { studioAuthHeaders } from "./studio-auth-headers.js"
import { bodyMessage, isArrayOf, isShape, isString, optional, readJson, readJsonObject } from "./json.js"

/**
 * The auth server's admin OAuth client API (`/auth/v1/admin/oauth/clients`). A client is one agent
 * product that registered itself, or was registered by hand, to ask people for access.
 *
 * The server keeps no resource on a client, so the list is every client of the project, those of
 * the Studio MCP and of the app MCP together.
 */
export interface OAuthClient {
  client_id: string
  client_name?: string
  client_uri?: string
  registration_type?: string
  redirect_uris?: string[]
  created_at?: string
}

const isOAuthClient = isShape({
  client_id: isString,
  client_name: optional(isString),
  client_uri: optional(isString),
  registration_type: optional(isString),
  redirect_uris: optional(isArrayOf(isString)),
  created_at: optional(isString),
})

const isClientList = isShape({ clients: optional(isArrayOf(isOAuthClient)) })

const clientsUrl = (client: SupatypeClient): string => `${client.url}/auth/v1/admin/oauth/clients`

async function failure(res: Response): Promise<Error> {
  const body = await readJsonObject(res).catch(() => ({}))
  return new Error(bodyMessage(body) ?? `${res.status} ${res.statusText}`)
}

export async function listOAuthClients(client: SupatypeClient): Promise<OAuthClient[]> {
  const res = await fetch(clientsUrl(client), { headers: studioAuthHeaders(client), credentials: "include" })
  if (!res.ok) throw await failure(res)
  return (await readJson(res, isClientList)).clients ?? []
}

export async function revokeOAuthClient(client: SupatypeClient, clientId: string): Promise<void> {
  const res = await fetch(`${clientsUrl(client)}/${encodeURIComponent(clientId)}`, {
    method: "DELETE",
    headers: studioAuthHeaders(client),
    credentials: "include",
  })
  if (!res.ok) throw await failure(res)
}
