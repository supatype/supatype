/**
 * `createAuth` exposes the client's passkey sign-in, like every framework binding's auth primitive.
 */

import { vi } from "vitest"
import { describePasskeyBinding, type PasskeyBindingHarness } from "../../client/tests/helpers/passkey-binding.js"

const lifecycle = vi.hoisted(() => ({ cleanup: [] as Array<() => void>, harness: null as PasskeyBindingHarness | null }))

vi.mock("solid-js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("solid-js")>()),
  onMount: (fn: () => void) => fn(),
  onCleanup: (fn: () => void) => lifecycle.cleanup.push(fn),
}))

vi.mock("../src/context.js", () => ({
  useSupatype: () => ({ auth: lifecycle.harness?.auth }),
}))

import { createAuth } from "../src/createAuth.js"

describePasskeyBinding(
  "createAuth",
  (harness) => {
    lifecycle.harness = harness
    const auth = createAuth()
    return { signInWithPasskey: auth.signInWithPasskey }
  },
  () => {
    for (const fn of lifecycle.cleanup.splice(0)) fn()
  },
)
