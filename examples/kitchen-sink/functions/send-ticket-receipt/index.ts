/**
 * The handler of the `ticket-receipt` queue: send a receipt for each claimed ticket.
 *
 * Supatype calls it with a batch of messages and reads back what happened to each one. A message
 * left out of the answer is retried, so every message is put in `ack`, `retry` or `dead`. Delivery
 * is at least once: the same message can arrive again, so a real mail call should be given the
 * ticket reference as its idempotency key.
 *
 * Only Supatype, or a caller with the service role key, can call it. A message still holds whatever
 * its sender put in it, so the body and each reference are checked before they are used.
 */
type Receipt = { id: string; attempt: number; message: { reference: string } }
type Answer = {
  ack: string[]
  retry: { id: string }[]
  dead: { id: string; reason: string }[]
}

export default async function handler(req: Request): Promise<Response> {
  // A body that is not a batch is refused. To the queue that is a failed call, so nothing is lost.
  const body: unknown = await req.json()
  if (!isBatch(body)) return Response.json({ error: "not a batch" }, { status: 400 })

  const answer: Answer = { ack: [], retry: [], dead: [] }

  for (const { id, attempt, message } of body.messages) {
    if (!message.reference.startsWith("KS-")) {
      // Trying again would not help, so it goes straight to the dead letters.
      answer.dead.push({ id, reason: "not a ticket reference" })
      continue
    }
    try {
      await sendReceipt(message.reference)
      answer.ack.push(id)
    } catch (error) {
      console.error(`receipt ${message.reference} failed on attempt ${attempt}`, error)
      answer.retry.push({ id })
    }
  }

  return Response.json(answer)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function isReceipt(value: unknown): value is Receipt {
  if (!isRecord(value) || !isRecord(value["message"])) return false
  return (
    typeof value["id"] === "string" &&
    typeof value["attempt"] === "number" &&
    typeof value["message"]["reference"] === "string"
  )
}

function isBatch(value: unknown): value is { messages: Receipt[] } {
  return isRecord(value) && Array.isArray(value["messages"]) && value["messages"].every(isReceipt)
}

/** Where a real project calls its email provider. It throws when the send fails. */
async function sendReceipt(reference: string): Promise<void> {
  console.log(`receipt for ticket ${reference}`)
}
