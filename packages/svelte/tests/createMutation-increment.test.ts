/**
 * Svelte's `createMutation` passes `"increment"` and `"decrement"` through to the client.
 */

import { vi } from "vitest"
import type { AnyDatabase, SupatypeClient } from "@supatype/client"
import { describeIncrementBinding } from "../../client/tests/helpers/increment-binding.js"

const lifecycle = vi.hoisted(() => ({ client: null as SupatypeClient<AnyDatabase> | null }))

vi.mock("../src/context.js", () => ({
  getSupatypeClient: () => lifecycle.client,
}))

import { createMutation } from "../src/createMutation.js"

describeIncrementBinding("svelte", (client, operation, data, options) => {
  lifecycle.client = client
  return createMutation<AnyDatabase>("points", operation).mutate(data, options)
})
