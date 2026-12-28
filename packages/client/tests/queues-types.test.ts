import { describe, expectTypeOf, it } from "vitest"
import type { QueueHandle, SupatypeClient } from "../src/index.js"

/** Without generated code (no `SupatypeQueues` augmentation here), a queue takes any name and `unknown` messages. */
describe("client.queues before generating", () => {
  it("is any name, with unknown messages", () => {
    type Queues = SupatypeClient["queues"]
    expectTypeOf<Queues["anything"]>().toEqualTypeOf<QueueHandle<unknown>>()
  })

  it("sends and consumes with no options", () => {
    type Handle = NonNullable<SupatypeClient["queues"]["send_welcome"]>
    expectTypeOf<Parameters<Handle["send"]>[0]>().toBeUnknown()
    expectTypeOf<Handle["consume"]>().toBeCallableWith()
  })
})
