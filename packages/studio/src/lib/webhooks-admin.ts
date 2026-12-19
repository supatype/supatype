import type { SupatypeClient } from "@supatype/client"
import { isArrayOf, isNumber, isOneOf, isShape, isString, isUnknown, nullable, optional, readJson, type Guard } from "./json.js"
import { adminFetch, functionsAdminError } from "./functions-admin.js"

/** One schema-declared webhook, as the admin API lists it. */
export interface WebhookEntry {
  name: string
  model: string
  table: string
  events: string[]
  url?: string | undefined
  urlFromEnv?: string | undefined
  secretFromEnv?: string | undefined
}

export const DELIVERY_STATUSES = ["pending", "sending", "retrying", "delivered", "failed"] as const
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number]

/** One HTTP attempt of one delivery. */
export interface DeliveryAttempt {
  id: number
  attemptNumber: number
  status: "delivered" | "retry" | "failed"
  startedAt: string
  finishedAt: string
  durationMs: number
  responseStatus?: number | undefined
  error?: string | undefined
}

/** One stored webhook delivery. */
export interface WebhookDelivery {
  id: string
  seq: number
  eventId: string
  webhook: string
  model: string
  table: string
  event: "create" | "update" | "delete"
  status: DeliveryStatus
  payload: unknown
  attempts: number
  cycleAttempts: number
  occurredAt: string
  createdAt: string
  nextAttemptAt: string | null
  lastAttemptAt: string | null
  finishedAt: string | null
  responseStatus?: number | undefined
  error?: string | undefined
  attemptLog: DeliveryAttempt[]
}

export interface WebhookListing {
  webhooks: WebhookEntry[]
}

const isWebhookEntry: Guard<WebhookEntry> = isShape({
  name: isString,
  model: isString,
  table: isString,
  events: isArrayOf(isString),
  url: optional(isString),
  urlFromEnv: optional(isString),
  secretFromEnv: optional(isString),
})

const isWebhookListing: Guard<WebhookListing> = isShape({ webhooks: isArrayOf(isWebhookEntry) })

const isAttempt: Guard<DeliveryAttempt> = isShape({
  id: isNumber,
  attemptNumber: isNumber,
  status: isOneOf(["delivered", "retry", "failed"] as const),
  startedAt: isString,
  finishedAt: isString,
  durationMs: isNumber,
  responseStatus: optional(isNumber),
  error: optional(isString),
})

const isDelivery: Guard<WebhookDelivery> = isShape({
  id: isString,
  seq: isNumber,
  eventId: isString,
  webhook: isString,
  model: isString,
  table: isString,
  event: isOneOf(["create", "update", "delete"] as const),
  status: isOneOf(DELIVERY_STATUSES),
  payload: isUnknown,
  attempts: isNumber,
  cycleAttempts: isNumber,
  occurredAt: isString,
  createdAt: isString,
  nextAttemptAt: nullable(isString),
  lastAttemptAt: nullable(isString),
  finishedAt: nullable(isString),
  responseStatus: optional(isNumber),
  error: optional(isString),
  attemptLog: isArrayOf(isAttempt),
})

/** A request to the webhooks admin API, under /admin/v1/webhooks through Studio's proxy. */
export function webhooksAdminFetch(client: SupatypeClient, path: string, init?: RequestInit): Promise<Response> {
  return adminFetch(client, "/admin/v1/webhooks", path, init)
}

/** The schema-declared webhooks. A refusal is thrown with its status, never read as no webhooks. */
export async function fetchWebhooks(client: SupatypeClient): Promise<WebhookListing> {
  const res = await webhooksAdminFetch(client, "")
  if (!res.ok) throw await functionsAdminError(res, "Could not list webhooks")
  return readJson(res, isWebhookListing)
}

/** One page of a webhook's delivery history, newest first. */
export async function fetchDeliveries(client: SupatypeClient, name: string, limit = 50, before?: number): Promise<WebhookDelivery[]> {
  const query = before === undefined ? `?limit=${limit}` : `?limit=${limit}&before=${before}`
  const res = await webhooksAdminFetch(client, `/${encodeURIComponent(name)}/deliveries${query}`)
  if (!res.ok) throw await functionsAdminError(res, `Could not load deliveries for ${name}`)
  return (await readJson(res, isShape({ deliveries: isArrayOf(isDelivery) }))).deliveries
}

/** Starts a fresh automatic delivery cycle for one stored delivery. */
export async function resendDelivery(client: SupatypeClient, name: string, id: string): Promise<WebhookDelivery> {
  const res = await webhooksAdminFetch(
    client,
    `/${encodeURIComponent(name)}/deliveries/${encodeURIComponent(id)}/resend`,
    { method: "POST" },
  )
  if (!res.ok) throw await functionsAdminError(res, `Could not resend the delivery`)
  return (await readJson(res, isShape({ delivery: isDelivery }))).delivery
}
