/**
 * `useAuth().signInWithPasskey`: the hook exposes the client's WebAuthn sign-in, so a component
 * calls one method and gets the session like password sign-in.
 */

import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, create } from "react-test-renderer"
import { createClient } from "@supatype/client"
import { SupatypeProvider } from "../src/context.js"
import { useAuth, type UseAuthReturn } from "../src/useAuth.js"

const TOKEN = {
  access_token: "header.eyJleHAiOjQxMDI0NDQ4MDB9.sig",
  refresh_token: "refresh",
  token_type: "bearer",
  expires_in: 3600,
  user: { id: "user-1", email: "ada@example.com", created_at: "", updated_at: "", app_metadata: {}, user_metadata: {} },
}

const probe: { auth: UseAuthReturn | null } = { auth: null }

function Probe(): React.ReactElement {
  probe.auth = useAuth()
  return <p />
}

function buffer(value: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(value)
  const result = new ArrayBuffer(encoded.length)
  new Uint8Array(result).set(encoded)
  return result
}

afterEach(() => {
  vi.unstubAllGlobals()
  probe.auth = null
})

describe("useAuth().signInWithPasskey", () => {
  it("signs in with a discoverable passkey and returns the session", async () => {
    const sent: string[] = []
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input)
      sent.push(url)
      if (url.endsWith("/passkeys/authentication/options")) {
        return new Response(JSON.stringify({
          challenge_id: "challenge-1",
          options: { publicKey: { challenge: "Y2hhbGxlbmdl", rpId: "localhost" } },
        }), { status: 200 })
      }
      return new Response(JSON.stringify(TOKEN), { status: 200 })
    }))
    vi.stubGlobal("navigator", {
      credentials: {
        get: vi.fn(async () => ({
          id: "cred-1",
          rawId: buffer("cred-1"),
          type: "public-key",
          clientExtensionResults: {},
          response: {
            clientDataJSON: buffer("client-data"),
            authenticatorData: buffer("auth-data"),
            signature: buffer("signature"),
            userHandle: buffer("user-1"),
          },
        })),
      },
    })
    const client = createClient({ url: "http://localhost:9999", anonKey: "anon" })
    await act(async () => {
      create(<SupatypeProvider client={client}><Probe /></SupatypeProvider>)
    })

    const result = await probe.auth!.signInWithPasskey()

    expect(result.error).toBeNull()
    expect(result.data.session?.accessToken).toBe("header.eyJleHAiOjQxMDI0NDQ4MDB9.sig")
    expect(result.data.user?.email).toBe("ada@example.com")
    expect(sent).toContain("http://localhost:9999/auth/v1/passkeys/authentication/options")
    expect(sent).toContain("http://localhost:9999/auth/v1/passkeys/authentication/verify")
  })
})
