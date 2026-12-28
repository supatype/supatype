/**
 * What generated code does to `client.queues`, checked by
 * `tsc --project type-tests/tsconfig.json` (part of `pnpm typecheck`). Each `@ts-expect-error`
 * fails that check if the line stops being an error.
 */
import type { QueueBatch, SupatypeClient } from "../src/index.js"

interface Welcome {
  userId: string
  locale: "en" | "de"
}

declare module "../src/index.js" {
  interface SupatypeQueues {
    sendWelcome: { name: "send_welcome"; message: Welcome }
  }
}

export async function typedQueue(client: SupatypeClient): Promise<void> {
  await client.queues.sendWelcome.send({ userId: "u-1", locale: "en" }, { delay: "10 minutes" })
  // @ts-expect-error "fr" is not a locale of the declared message
  await client.queues.sendWelcome.send({ userId: "u-1", locale: "fr" })
  // @ts-expect-error userId is required
  await client.queues.sendWelcome.send({ locale: "en" })

  for await (const batch of client.queues.sendWelcome.consume({ batchSize: 10 })) {
    for (const m of batch.messages) {
      const message: Welcome = m.message
      void message
      batch.retry(m, { after: "1 minute" })
    }
  }
}

export function messagesAreTyped(batch: QueueBatch<Welcome>): Welcome["locale"] | undefined {
  return batch.messages[0]?.message.locale
}

// @ts-expect-error no queue is declared with this name
export type UndeclaredQueue = SupatypeClient["queues"]["invoices"]
