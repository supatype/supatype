import type { SupatypeClient } from "@supatype/client"
import { bodyErrorText, isArrayOf, isShape, nullable, optional, readJsonObject, type Guard } from "./json.js"
import { studioAuthHeaders } from "./studio-auth-headers.js"

/**
 * A functions admin API refusal, as an error naming what failed, the HTTP status and the server's
 * own words when it gave any. A refusal is never read as an empty answer: that is how a server
 * without the route came to say "No functions deployed".
 */
export async function functionsAdminError(res: Response, what: string): Promise<Error> {
  const said = bodyErrorText(await readJsonObject(res))
  const status = res.statusText === "" ? `HTTP ${res.status}` : `HTTP ${res.status} ${res.statusText}`
  return new Error(said === undefined ? `${what} (${status})` : `${what} (${status}): ${said}`)
}

/**
 * A request to the functions admin API (each function's list entry, logs and env), at its own
 * address under the admin API, /admin/v1/functions, as the signed-in user. It used to be
 * /functions/v1/admin, where it hid a project function named "admin".
 */
export function functionsAdminFetch(client: SupatypeClient, path: string, init?: RequestInit): Promise<Response> {
  return adminFetch(client, "/admin/v1/functions", path, init)
}

/** A request under one admin API base path, as the signed-in user, sending and expecting JSON. */
export function adminFetch(client: SupatypeClient, base: string, path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${client.url}${base}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...studioAuthHeaders(client),
      ...init?.headers,
    },
  })
}

/** The functions admin API's list bodies: `{ data: [...] }`, where an empty list may be null. */
export function isDataList<T>(item: Guard<T>): Guard<{ data?: T[] | null }> {
  return isShape({ data: optional(nullable(isArrayOf(item))) })
}
