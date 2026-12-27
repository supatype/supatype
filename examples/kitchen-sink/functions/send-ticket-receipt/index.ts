/**
 * The handler of the `ticket-receipt` queue: send a receipt for each claimed ticket.
 *
 * Supatype calls it with a batch of messages and reads back what happened to each one. A message
 * left out of the answer is retried, so every message is put in `ack`, `retry` or `dead`. Delivery
 * is at least once: the same message can arrive again, so a real mail call should be given the
 * ticket reference as its idempotency key.
 *
 * It is still an ordinary function, so anyone can post a body to it. That is why it holds no
 * service role and does nothing a made-up reference could abuse.
 */
type Receipt = { id: string; attempt: number; message: { reference: string } }
type Answer = {
  ack: string[]
  retry: { id: string }[]
  dead: { id: string; reason: string }[]
}

export default async function handler(req: Request): Promise<Response> {
  const { messages } = (await req.json()) as { queue: string; messages: Receipt[] }
  const answer: Answer = { ack: [], retry: [], dead: [] }

  for (const { id, attempt, message } of messages) {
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

/** Where a real project calls its email provider. It throws when the send fails. */
async function sendReceipt(reference: string): Promise<void> {
  console.log(`receipt for ticket ${reference}`)
}
