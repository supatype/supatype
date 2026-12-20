/**
 * `useAuth` exposes the client's passkey sign-in, like every framework binding's auth primitive.
 */

import { vi } from "vitest"
import { describePasskeyBinding, type PasskeyBindingHarness } from "../../client/tests/helpers/passkey-binding.js"

const lifecycle = vi.hoisted(() => ({ unmount: [] as Array<() => void>, harness: null as PasskeyBindingHarness | null }))

vi.mock("vue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("vue")>()),
  onMounted: (fn: () => void) => fn(),
  onUnmounted: (fn: () => void) => lifecycle.unmount.push(fn),
}))

vi.mock("../src/context.js", () => ({
  useSupatype: () => ({ auth: lifecycle.harness?.auth }),
}))

import { useAuth } from "../src/useAuth.js"

describePasskeyBinding(
  "useAuth",
  (harness) => {
    lifecycle.harness = harness
    const auth = useAuth()
    return { signInWithPasskey: auth.signInWithPasskey }
  },
  () => {
    for (const fn of lifecycle.unmount.splice(0)) fn()
  },
)
