import { vi, describe, it, expect, beforeEach, afterEach } from "vitest"
import type { Session, User } from "../../src/types.js"
import { SupatypeError } from "../../src/errors.js"

/**
 * What every framework binding's auth primitive owes passkey sign-in: forward the optional email
 * options to the client's `signInWithPasskey` and return its result or refusal unchanged.
 */
type PasskeyResult = { data: { session: Session | null; user: User | null }; error: SupatypeError | null }

export interface PasskeyBindingHarness {
  auth: {
    initialize: () => Promise<{ error: null }>
    getSession: () => Promise<{ data: { session: Session | null }; error: null }>
    onAuthStateChange: () => { data: { subscription: { unsubscribe(): void } } }
    signInWithPasskey: ReturnType<typeof vi.fn<(options?: { email?: string | undefined }) => Promise<PasskeyResult>>>
  }
}

export interface PasskeyBindingProbe {
  signInWithPasskey(options?: { email?: string | undefined }): Promise<PasskeyResult>
}

function createHarness(): PasskeyBindingHarness {
  return {
    auth: {
      initialize: () => Promise.resolve({ error: null }),
      getSession: () => Promise.resolve({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
      signInWithPasskey: vi.fn<(options?: { email?: string | undefined }) => Promise<PasskeyResult>>(),
    },
  }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

export function describePasskeyBinding(
  name: string,
  mount: (harness: PasskeyBindingHarness) => PasskeyBindingProbe,
  unmount: () => void,
): void {
  describe(`${name} passkeys`, () => {
    let harness: PasskeyBindingHarness

    beforeEach(() => {
      harness = createHarness()
    })
    afterEach(() => {
      unmount()
    })

    it("forwards options to the client and returns its session", async () => {
      const result: PasskeyResult = {
        data: {
          session: {
            accessToken: "token",
            tokenType: "bearer",
            expiresIn: 3600,
            refreshToken: "refresh",
            user: { id: "u1", appMetadata: {}, userMetadata: {}, createdAt: "", updatedAt: "" },
          },
          user: { id: "u1", appMetadata: {}, userMetadata: {}, createdAt: "", updatedAt: "" },
        },
        error: null,
      }
      harness.auth.signInWithPasskey.mockResolvedValue(result)

      const bound = await mount(harness).signInWithPasskey({ email: "ada@example.com" })
      await settle()

      expect(harness.auth.signInWithPasskey).toHaveBeenCalledWith({ email: "ada@example.com" })
      expect(bound).toEqual(result)
    })

    it("returns the server refusal unchanged", async () => {
      const refusal = new SupatypeError({ message: "Passkeys are disabled", code: "passkey_disabled", status: 404 })
      harness.auth.signInWithPasskey.mockResolvedValue({ data: { session: null, user: null }, error: refusal })

      const bound = await mount(harness).signInWithPasskey()

      expect(bound.error).toEqual(refusal)
    })
  })
}
