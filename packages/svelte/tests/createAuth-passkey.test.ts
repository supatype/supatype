/**
 * `createAuth` exposes the client's passkey sign-in, like every framework binding's auth primitive.
 */

import { vi } from "vitest"
import { describePasskeyBinding, type PasskeyBindingHarness } from "../../client/tests/helpers/passkey-binding.js"

const lifecycle = vi.hoisted(() => ({ destroy: [] as Array<() => void>, harness: null as PasskeyBindingHarness | null }))

vi.mock("svelte", async (importOriginal) => ({
  ...(await importOriginal<typeof import("svelte")>()),
  onDestroy: (fn: () => void) => lifecycle.destroy.push(fn),
}))

vi.mock("../src/context.js", () => ({
  getSupatypeClient: () => ({ auth: lifecycle.harness?.auth }),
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
    for (const fn of lifecycle.destroy.splice(0)) fn()
  },
)
