/**
 * Vue's `useMutation` passes `"increment"` and `"decrement"` through to the client.
 */

import { vi } from "vitest"
import type { AnyDatabase, SupatypeClient } from "@supatype/client"
import { describeIncrementBinding } from "../../client/tests/helpers/increment-binding.js"

const lifecycle = vi.hoisted(() => ({ client: null as SupatypeClient<AnyDatabase> | null }))

vi.mock("../src/context.js", () => ({
  useSupatype: () => lifecycle.client,
}))

import { useMutation } from "../src/useMutation.js"

describeIncrementBinding("vue", (client, operation, data, options) => {
  lifecycle.client = client
  return useMutation<AnyDatabase>("points", operation).mutate(data, options)
})
