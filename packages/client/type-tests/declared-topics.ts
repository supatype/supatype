/**
 * What generated code does to `client.topics`, checked in a project of its own.
 *
 * This file augments `SupatypeTopics` the way `supatype generate` does, so it must not share a
 * TypeScript project with the tests that expect the unaugmented client. It is checked by
 * `tsc --project type-tests/tsconfig.json` (part of `pnpm typecheck`), and each `@ts-expect-error`
 * fails that check if the line stops being an error.
 */
import type { SupatypeClient, TopicBatch } from "../src/index.js"

interface OrderEvent {
  orderId: string
  status: "placed" | "paid"
}

declare module "../src/index.js" {
  interface SupatypeTopics {
    orderEvents: { name: "order_events"; event: OrderEvent; groups: "fulfilment" | "email" }
    auditLog: { name: "audit_log"; event: { actor: string }; groups: never }
  }
}

export async function typed(client: SupatypeClient): Promise<void> {
  await client.topics.orderEvents.publish({ orderId: "o-1", status: "placed" })
  // @ts-expect-error "lost" is not a status of the declared event
  await client.topics.orderEvents.publish({ orderId: "o-1", status: "lost" })
  // @ts-expect-error orderId is required
  await client.topics.orderEvents.publish({ status: "placed" })

  for await (const batch of client.topics.orderEvents.consume({ group: "fulfilment" })) {
    const events: OrderEvent[] = batch.events
    void events
    await batch.commit()
  }
  // @ts-expect-error "billing" is not a declared group
  client.topics.orderEvents.consume({ group: "billing" })
}

export function eventsAreTyped(batch: TopicBatch<OrderEvent>): OrderEvent["status"] | undefined {
  return batch.events[0]?.status
}

// @ts-expect-error no topic is declared with this name
export type Undeclared = SupatypeClient["topics"]["invoices"]
