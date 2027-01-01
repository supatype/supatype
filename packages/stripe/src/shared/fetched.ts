// Reading from Stripe where a failure means trying the whole thing again later.
import type { FunctionContext, Row } from "./context.js"
import { reply } from "./net.js"
import { isTemporary, stripeGet, type StripeAnswer } from "./stripe.js"
import { isRecord, list, text } from "./values.js"

/** It could not be done now, so it is asked for again. `status` is Stripe's answer, and 0 when there was none. */
export class SendAgain extends Error {
  constructor(message: string, readonly status = 0) {
    super(message)
  }
}

/** A refusal that trying again will not change is told to the person. Anything else is tried again soon. */
export function refusalFor(error: unknown): Response {
  if (!(error instanceof SendAgain)) throw error
  const { message, status } = error
  return reply(isTemporary(status) ? 503 : 422, message)
}

export function bodyOf(answer: StripeAnswer): Record<string, unknown> {
  if (!answer.ok) throw new SendAgain(answer.reason, answer.status)
  return answer.body
}

/** Null when Stripe has no such record. Stripe still answers for a deleted one, and says that it is deleted. */
export async function current(ctx: FunctionContext, path: string): Promise<Row | null> {
  const answer = await stripeGet(ctx, path)
  if (!answer.ok && answer.status === 404) return null
  const body = bodyOf(answer)
  return body["deleted"] === true ? null : body
}

export interface Page {
  rows: Row[]
  /** Where the next page starts. Null on the last one. */
  next: string | null
}

export async function pageOf(ctx: FunctionContext, path: string, after: string | null): Promise<Page> {
  const body = bodyOf(await stripeGet(ctx, after === null ? path : `${path}&starting_after=${encodeURIComponent(after)}`))
  const rows = list(body["data"]).filter(isRecord)
  return { rows, next: body["has_more"] === true ? text(rows.at(-1)?.["id"]) : null }
}
