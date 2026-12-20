import { describe, expectTypeOf, it } from "vitest"
import type {
  All,
  Any,
  Eq,
  In,
  LoggedIn,
  Not,
  Owner,
  Private,
  Public,
  Role,
  Rows,
  Timestamp,
  Topic,
  TopicConfig,
  UUID,
} from "../src/index.js"

type Event = { orderId: UUID; status: "placed" | "paid"; total: number; at?: Timestamp; note?: string }

describe("Topic", () => {
  it("accepts the declaration in the contract", () => {
    type Orders = Topic<"order-events", {
      event: Event
      key: "orderId"
      bands: 4
      retention: "30 days"
      durability: "durable"
      access: {
        publish: Any<[Private, Role<"api">]>
        subscribe: Role<"worker">
      }
      groups: { fulfilment: Role<"worker"> }
    }>
    expectTypeOf<Orders>().not.toBeNever()
  })

  it("needs only an event", () => {
    expectTypeOf<Topic<"t", { event: Event }>>().not.toBeNever()
  })

  it("takes every rule D8 allows, composed", () => {
    expectTypeOf<Topic<"t", {
      event: Event
      access: {
        publish: Public
        subscribe: All<[LoggedIn, Not<Role<"banned">>, Any<[Role<"a">, Private]>]>
      }
    }>>().not.toBeNever()
  })

  it("refuses a key that is not a field of the event", () => {
    // @ts-expect-error `nope` is not an event field
    type Bad = Topic<"t", { event: Event; key: "nope" }>
    void expectTypeOf<Bad>()
  })

  it("refuses a band count that is not a number", () => {
    // @ts-expect-error bands is a number
    type Bad = Topic<"t", { event: Event; bands: "four" }>
    void expectTypeOf<Bad>()
  })

  it("refuses an unknown durability", () => {
    // @ts-expect-error not one of relaxed, durable, replicated
    type Bad = Topic<"t", { event: Event; durability: "forever" }>
    void expectTypeOf<Bad>()
  })

  it("refuses a row-bound rule on an operation", () => {
    // @ts-expect-error a topic has no row to bind Owner to
    type Bad = Topic<"t", { event: Event; access: { publish: Owner<"orderId"> } }>
    void expectTypeOf<Bad>()
  })

  it("refuses a row-bound rule nested inside Any", () => {
    // @ts-expect-error Rows is row-bound
    type Bad = Topic<"t", { event: Event; access: { subscribe: Any<[Role<"a">, In<"orderId", Rows<"x", "y", Eq<"a", "b">>>]> } }>
    void expectTypeOf<Bad>()
  })

  it("refuses a row-bound rule as a group rule", () => {
    // @ts-expect-error groups take the same rules
    type Bad = Topic<"t", { event: Event; groups: { g: Owner<"orderId"> } }>
    void expectTypeOf<Bad>()
  })

  it("exposes TopicConfig", () => {
    expectTypeOf<TopicConfig<Event>["event"]>().toEqualTypeOf<Event>()
  })
})
