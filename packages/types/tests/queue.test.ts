import { describe, expectTypeOf, it } from "vitest"
import type {
  All,
  Any,
  Email,
  Eq,
  In,
  LoggedIn,
  MessagingRule,
  Not,
  Owner,
  Private,
  Public,
  Queue,
  QueueConfig,
  Role,
  Rows,
  Timestamp,
  TopicRule,
  UUID,
} from "../src/index.js"

type Message = { userId: UUID; locale: "en" | "de" }

describe("Queue", () => {
  it("accepts the declaration in the contract", () => {
    type Welcome = Queue<"send-welcome", {
      message: Message
      visibility: "30 seconds"
      attempts: 5
      backoff: "10 seconds"
      retention: "7 days"
      partitions: 4
      access: {
        send: Any<[Private, Role<"api">]>
        receive: Role<"worker">
      }
      handler: { function: "send-welcome"; batch: 10; timeout: 30000 }
    }>
    expectTypeOf<Welcome>().not.toBeNever()
  })

  it("needs only a message", () => {
    expectTypeOf<Queue<"q", { message: Message }>>().not.toBeNever()
  })

  it("takes every message field type a topic event takes", () => {
    type Address = { city: string; zip?: string }
    expectTypeOf<Queue<"q", {
      message: {
        a: string
        b: number
        c: boolean
        d: UUID
        e: Timestamp
        f: "one"
        g?: "one" | "two"
        h: Address
        i: string[]
        j: Array<{ k: UUID; l: ("x" | "y")[] }>
        m?: boolean
      }
    }>>().not.toBeNever()
  })

  it("takes a message declared as an interface", () => {
    interface Job {
      id: UUID
    }
    expectTypeOf<Queue<"q", { message: Job }>>().not.toBeNever()
  })

  it("takes every rule D2 allows, composed", () => {
    expectTypeOf<Queue<"q", {
      message: Message
      access: {
        send: Public
        receive: All<[LoggedIn, Not<Role<"banned">>, Any<[Role<"a">, Private]>]>
      }
    }>>().not.toBeNever()
  })

  it("refuses a Date field", () => {
    // @ts-expect-error Date is not a message field type, Timestamp is
    type Bad = Queue<"q", { message: { at: Date } }>
    void expectTypeOf<Bad>()
  })

  it("refuses a scalar the extractor cannot read", () => {
    // @ts-expect-error Email is not one of the message field types
    type Bad = Queue<"q", { message: { to: Email } }>
    void expectTypeOf<Bad>()
  })

  it("refuses a union that is not all string literals", () => {
    // @ts-expect-error string or number is two types
    type Bad = Queue<"q", { message: { v: string | number } }>
    // @ts-expect-error numeric literals are not string literals
    type Numbers = Queue<"q", { message: { v: 1 | 2 } }>
    // @ts-expect-error null is not a message field type
    type Nullable = Queue<"q", { message: { v: string | null } }>
    void expectTypeOf<[Bad, Numbers, Nullable]>()
  })

  it("refuses an unsupported type nested in an object or an array", () => {
    // @ts-expect-error bigint inside an object
    type Nested = Queue<"q", { message: { o: { n: bigint } } }>
    // @ts-expect-error Date inside an array
    type Listed = Queue<"q", { message: { o?: Date[] } }>
    void expectTypeOf<[Nested, Listed]>()
  })

  it("refuses any, unknown, functions, records and tuples", () => {
    // @ts-expect-error unknown has no shape
    type Unknown = Queue<"q", { message: { v: unknown } }>
    // @ts-expect-error a function cannot travel as JSON
    type Fn = Queue<"q", { message: { v: () => void } }>
    // @ts-expect-error a record has no declared fields
    type Rec = Queue<"q", { message: { v: Record<string, string> } }>
    // @ts-expect-error a tuple is not an array of one type
    type Tuple = Queue<"q", { message: { v: [string, string] } }>
    void expectTypeOf<[Unknown, Fn, Rec, Tuple]>()
  })

  it("refuses a row-bound rule on an operation", () => {
    // @ts-expect-error a queue has no row to bind Owner to
    type Bad = Queue<"q", { message: Message; access: { send: Owner<"userId"> } }>
    void expectTypeOf<Bad>()
  })

  it("refuses a row-bound rule nested inside Any", () => {
    // @ts-expect-error Rows is row-bound
    type Bad = Queue<"q", { message: Message; access: { receive: Any<[Role<"a">, In<"userId", Rows<"x", "y", Eq<"a", "b">>>]> } }>
    void expectTypeOf<Bad>()
  })

  it("refuses a topic operation", () => {
    // @ts-expect-error a queue has send and receive
    type Bad = Queue<"q", { message: Message; access: { publish: Public } }>
    void expectTypeOf<Bad>()
  })

  it("refuses the options only a topic has", () => {
    // @ts-expect-error a queue has no key
    type Keyed = Queue<"q", { message: Message; key: "userId" }>
    // @ts-expect-error a queue has no bands
    type Banded = Queue<"q", { message: Message; bands: 4 }>
    // @ts-expect-error a queue has no durability
    type Durable = Queue<"q", { message: Message; durability: "durable" }>
    // @ts-expect-error a queue has no groups
    type Grouped = Queue<"q", { message: Message; groups: { g: Public } }>
    void expectTypeOf<[Keyed, Banded, Durable, Grouped]>()
  })

  it("refuses options of the wrong type", () => {
    // @ts-expect-error attempts is a number
    type Attempts = Queue<"q", { message: Message; attempts: "five" }>
    // @ts-expect-error a handler names its function
    type Handler = Queue<"q", { message: Message; handler: { batch: 10 } }>
    void expectTypeOf<[Attempts, Handler]>()
  })

  it("exposes QueueConfig, and TopicRule as an alias of MessagingRule", () => {
    expectTypeOf<QueueConfig<Message>["message"]>().toEqualTypeOf<Message>()
    expectTypeOf<TopicRule>().toEqualTypeOf<MessagingRule>()
  })
})
