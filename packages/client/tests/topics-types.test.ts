import { describe, expectTypeOf, it } from "vitest"
import type { SupatypeClient, TopicHandle } from "../src/index.js"

/** Without generated code (no `SupatypeTopics` augmentation here), a topic takes any name and `unknown` events. */
describe("client.topics before generating", () => {
  it("is any name, with unknown events and any group", () => {
    type Topics = SupatypeClient["topics"]
    expectTypeOf<Topics["anything"]>().toEqualTypeOf<TopicHandle<unknown, string>>()
  })

  it("publishes and consumes with string names", () => {
    type Handle = NonNullable<SupatypeClient["topics"]["order_events"]>
    expectTypeOf<Parameters<Handle["publish"]>[0]>().toBeUnknown()
    expectTypeOf<Parameters<Handle["consume"]>[0]["group"]>().toBeString()
  })
})
