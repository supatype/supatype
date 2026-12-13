import { HttpError } from "./http.js"
import { SERVICE_ROLE_KEY_ENV } from "./realtime-admin-client.js"
import type { StudioCaller } from "./studio-caller.js"

/**
 * How this control plane reaches the project server's own admin routes (`/admin/...` on the gateway).
 *
 * `SUPATYPE_SERVER_URL` is set by the self-host compose the CLI writes. The credential is the
 * project's service-role key, the same one the realtime admin client presents.
 */

export const SERVER_URL_ENV = "SUPATYPE_SERVER_URL"

export interface ServerAdmin {
  url: string
  serviceRoleKey: string
}

/** The address of the project server when this control plane has one, else null. */
export function serverAdminOrNull(): ServerAdmin | null {
  const url = process.env[SERVER_URL_ENV]?.trim() ?? ""
  const serviceRoleKey = process.env[SERVICE_ROLE_KEY_ENV]?.trim() ?? ""
  if (url === "" || serviceRoleKey === "") return null
  return { url: url.replace(/\/$/, ""), serviceRoleKey }
}

/** The address of the project server, or the refusal that says why it cannot be reached. */
export function serverAdmin(): ServerAdmin {
  const admin = serverAdminOrNull()
  if (admin === null) {
    throw new HttpError(503, "not_configured", `${SERVER_URL_ENV} and ${SERVICE_ROLE_KEY_ENV} must both be set on the control plane`)
  }
  return admin
}

/** One request to the project server's admin API, as the service role, for `caller` when there is one. */
export async function callServer(
  admin: ServerAdmin,
  path: string,
  init: { method?: string; body?: string; caller?: StudioCaller; timeoutMs?: number } = {},
): Promise<Response> {
  const headers: Record<string, string> = { Authorization: `Bearer ${admin.serviceRoleKey}` }
  const actor = init.caller?.actor ?? null
  if (actor !== null) headers["X-Supatype-Studio-Actor"] = actor
  if (init.body !== undefined) headers["Content-Type"] = "application/json"
  return fetch(`${admin.url}${path}`, {
    method: init.method ?? "GET",
    headers,
    ...(init.body !== undefined && { body: init.body }),
    signal: AbortSignal.timeout(init.timeoutMs ?? 10_000),
  })
}
