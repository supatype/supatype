/**
 * The connections of integrations that take a key a person pastes in. Every request goes through
 * Studio's proxy. No answer ever holds the key.
 */
import type { SupatypeClient } from "@supatype/client"
import type { ConnectionDetails, ConnectionDisplay } from "@supatype/types"
import { adminFetch } from "./functions-admin.js"
import {
  bodyMessage, isArrayOf, isBoolean, isOneOf, isShape, isString, isUnknown, optional, readJson, readJsonObject,
  type FromShape, type Guard,
} from "./json.js"

const BASE = "/integrations/v1/connections"

export const SERVER_NEEDS_UPDATE = "This project's server needs updating before Studio can connect outside services."

const statusShape = {
  integration: isString,
  connected: isBoolean,
  display: optional(isUnknown),
  details: optional(isUnknown),
  connectedBy: optional(isString),
  connectedAt: optional(isString),
  encryptionOn: isBoolean,
  eventsUrl: isString,
  eventsReachable: isBoolean,
  eventSecret: isOneOf(["connection", "setting", "none"] as const),
  catchUp: optional(isShape({
    status: isOneOf(["due", "running", "idle", "failed"] as const),
    nextAt: isString,
    completedAt: optional(isString),
    lastError: optional(isString),
  })),
  leftover: optional(isBoolean),
  asksSiteAddress: optional(isBoolean),
  siteAddress: optional(isString),
}

type WireStatus = FromShape<typeof statusShape>

/** How one integration's connection stands. A malformed `display` or `details` is left out. */
export type Connection = Omit<WireStatus, "display" | "details"> & {
  display?: ConnectionDisplay
  details?: ConnectionDetails
}

export const titleOf = ({ display, integration }: Connection): string => display?.title ?? integration

export interface PastedKey {
  key: string
  eventSecret?: string
  siteAddress?: string
}

const isDisplay: Guard<ConnectionDisplay> = isShape({
  title: isString,
  summary: optional(isString),
  keyName: isString,
  keyUrl: isString,
  steps: optional(isArrayOf(isString)),
  permissions: optional(isArrayOf(isShape({ name: isString, level: isString }))),
  listen: optional(isString),
})

const isDetails: Guard<ConnectionDetails> = isShape({
  badge: optional(isString),
  facts: optional(isArrayOf(isShape({ label: isString, value: isString }))),
  notices: optional(isArrayOf(isString)),
  beforeLeaving: optional(isString),
})

const isStatus: Guard<WireStatus> = isShape(statusShape)

function toConnection({ display, details, ...rest }: WireStatus): Connection {
  return {
    ...rest,
    ...(isDisplay(display) && { display }),
    ...(isDetails(details) && { details }),
  }
}

/** The server's message is written for a person, so it is shown as it is. */
async function refusal(res: Response): Promise<Error> {
  const said = bodyMessage(await readJsonObject(res))
  return new Error(said ?? `The request did not work (HTTP ${res.status}).`)
}

async function requestStatus(client: SupatypeClient, path: string, init?: RequestInit): Promise<Connection> {
  const res = await adminFetch(client, BASE, path, init)
  if (!res.ok) throw await refusal(res)
  return toConnection(await readJson(res, isStatus))
}

export async function fetchConnections(client: SupatypeClient): Promise<Connection[]> {
  const res = await adminFetch(client, BASE, "")
  if (res.status === 404) throw new Error(SERVER_NEEDS_UPDATE)
  if (!res.ok) throw await refusal(res)
  const body = await readJson(res, isShape({ connections: isArrayOf(isStatus) }))
  return body.connections.map(toConnection)
}

const pathOf = (integration: string): string => `/${encodeURIComponent(integration)}`

export function connectKey(client: SupatypeClient, integration: string, pasted: PastedKey): Promise<Connection> {
  return requestStatus(client, pathOf(integration), { method: "PUT", body: JSON.stringify(pasted) })
}

/** Changes where people are sent back to, and leaves the key alone. */
export function saveSiteAddress(client: SupatypeClient, integration: string, siteAddress: string): Promise<Connection> {
  return requestStatus(client, `${pathOf(integration)}/site-address`, { method: "PUT", body: JSON.stringify({ siteAddress }) })
}

export function disconnect(client: SupatypeClient, integration: string): Promise<Connection> {
  return requestStatus(client, pathOf(integration), { method: "DELETE" })
}

/** Asks the server to check the service now. The check itself runs in the background. */
export function checkNow(client: SupatypeClient, integration: string): Promise<Connection> {
  return requestStatus(client, `${pathOf(integration)}/catch-up`, { method: "POST" })
}

/** How long before its time a check counts as about to run, to allow for clocks that differ. */
const DUE_SOON_MS = 60_000

/** True while a check is running, about to run, or the first copy has not finished. */
export function isChecking({ connected, catchUp }: Connection, now = Date.now()): boolean {
  if (!connected || catchUp === undefined) return false
  if (catchUp.status === "failed" || catchUp.status === "idle") return false
  if (catchUp.status === "running" || catchUp.completedAt === undefined) return true
  return Date.parse(catchUp.nextAt) <= now + DUE_SOON_MS
}
