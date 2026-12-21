import type { Any, Private, Role, Topic, UUID } from "@supatype/types"

/**
 * The topic the topics integration test drives. Two bands so ordering is checked per key, not by
 * luck of a single band. Each test uses its own group, so the tests do not share a read position.
 */
export type IntegrationOrders = Topic<"integration-orders", {
  event: {
    orderId: UUID
    status: "placed" | "paid" | "shipped"
    seq: number
  }
  key: "orderId"
  bands: 2
  access: {
    publish: Any<[Private, Role<"api">]>
    subscribe: Role<"worker">
  }
  groups: {
    fulfilment: Role<"worker">
    email: Role<"worker">
    restart: Role<"worker">
    nudge: Role<"worker">
  }
}>
