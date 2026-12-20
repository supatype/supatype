import { afterEach, describe, expect, it, vi } from "vitest"
import { AuthClient } from "../src/auth.js"
import { fetchCall, jsonBody, mockFetch, type FetchMock } from "./support/fetch-mock.js"

const AUTH_URL = "http://localhost:9999/auth/v1"
const HEADERS = { apikey: "anon", "Content-Type": "application/json" }

const USER = {
  id: "user-1",
  email: "ada@example.com",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  app_metadata: {},
  user_metadata: {},
}

const TOKEN_RESPONSE = {
  access_token: "access-token-123",
  refresh_token: "refresh-token-abc",
  token_type: "bearer",
  expires_in: 3600,
  user: USER,
}

function base64url(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url")
}

function buffer(text: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(text)
  const result = new ArrayBuffer(encoded.length)
  new Uint8Array(result).set(encoded)
  return result
}

function optionsResponse(body: Record<string, unknown> = {}) {
  return {
    challenge_id: "challenge-id",
    expires_at: 123456,
    options: {
      publicKey: {
        challenge: base64url("server-challenge"),
        rpId: "localhost",
        timeout: 60000,
        allowCredentials: [{ type: "public-key", id: base64url("cred-1"), transports: ["internal"] }],
        userVerification: "preferred",
        ...body,
      },
    },
  }
}

function assertionCredential() {
  return {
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
  }
}

function stubNavigator(get: (options: CredentialRequestOptions) => Promise<unknown>) {
  const mock = vi.fn(get)
  vi.stubGlobal("navigator", { credentials: { get: mock } })
  return mock
}

function stubFetchSequence(first: unknown, second: unknown = TOKEN_RESPONSE): FetchMock {
  const fetch = mockFetch(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    const body = url.endsWith("/passkeys/authentication/options") ? first : second
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } })
  })
  vi.stubGlobal("fetch", fetch)
  return fetch
}

function bytesOf(source: BufferSource | undefined): number[] {
  if (source === undefined) return []
  if (source instanceof Uint8Array) return Array.from(source)
  if (ArrayBuffer.isView(source)) return Array.from(new Uint8Array(source.buffer, source.byteOffset, source.byteLength))
  return Array.from(new Uint8Array(source))
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("AuthClient.signInWithPasskey()", () => {
  it("signs in without an email using a discoverable credential", async () => {
    const get = stubNavigator(async () => assertionCredential())
    const fetch = stubFetchSequence(optionsResponse({ allowCredentials: undefined }))
    const client = new AuthClient(AUTH_URL, HEADERS)
    const events: string[] = []
    client.onAuthStateChange((event) => events.push(event))

    const { data, error } = await client.signInWithPasskey()

    expect(error).toBeNull()
    expect(data.session?.accessToken).toBe("access-token-123")
    expect(data.user?.email).toBe("ada@example.com")
    expect(events).toContain("SIGNED_IN")

    expect(fetchCall(fetch, 0).url).toBe(`${AUTH_URL}/passkeys/authentication/options`)
    expect(fetchCall(fetch, 0).init.method).toBe("POST")
    expect(jsonBody(fetchCall(fetch, 0).init)).toEqual({})

    expect(get).toHaveBeenCalledTimes(1)
    const request = get.mock.calls[0]?.[0]
    expect(request?.publicKey?.rpId).toBe("localhost")
    expect(bytesOf(request?.publicKey?.challenge)).toEqual(Array.from(new TextEncoder().encode("server-challenge")))
    expect(request?.publicKey?.allowCredentials).toBeUndefined()

    expect(fetchCall(fetch, 1).url).toBe(`${AUTH_URL}/passkeys/authentication/verify`)
    const verifyBody = jsonBody(fetchCall(fetch, 1).init)
    expect(verifyBody["challenge_id"]).toBe("challenge-id")
    expect(verifyBody["credential_response"]).toEqual({
      id: "cred-1",
      rawId: base64url("cred-1"),
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: base64url("client-data"),
        authenticatorData: base64url("auth-data"),
        signature: base64url("signature"),
        userHandle: base64url("user-1"),
      },
    })
  })

  it("sends email first and restricts allowed credentials", async () => {
    const get = stubNavigator(async () => assertionCredential())
    const fetch = stubFetchSequence(optionsResponse())
    const client = new AuthClient(AUTH_URL, HEADERS)

    const { data, error } = await client.signInWithPasskey({ email: " ada@example.com " })

    expect(error).toBeNull()
    expect(data.session?.accessToken).toBe("access-token-123")
    expect(jsonBody(fetchCall(fetch, 0).init)).toEqual({ email: "ada@example.com" })
    const request = get.mock.calls[0]?.[0]
    const allowed = request?.publicKey?.allowCredentials
    expect(allowed).toHaveLength(1)
    expect(allowed?.[0]?.type).toBe("public-key")
    expect(bytesOf(allowed?.[0]?.id)).toEqual(Array.from(new TextEncoder().encode("cred-1")))
    expect(allowed?.[0]?.transports).toEqual(["internal"])
  })

  it("returns the server refusal from the options request without prompting", async () => {
    const get = stubNavigator(async () => assertionCredential())
    const refusal = { code: 404, error_code: "passkey_disabled", msg: "Passkeys are disabled" }
    vi.stubGlobal("fetch", mockFetch(async () => new Response(JSON.stringify(refusal), { status: 404 })))
    const client = new AuthClient(AUTH_URL, HEADERS)

    const { data, error } = await client.signInWithPasskey()

    expect(data.session).toBeNull()
    expect(error?.code).toBe("passkey_disabled")
    expect(error?.status).toBe(404)
    expect(get).not.toHaveBeenCalled()
  })

  it("returns the server refusal from verify without creating a session", async () => {
    stubNavigator(async () => assertionCredential())
    const refusal = { code: 400, error_code: "webauthn_verification_failed", msg: "Credential verification failed" }
    const fetch = mockFetch(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith("/passkeys/authentication/options")) {
        return new Response(JSON.stringify(optionsResponse()), { status: 200 })
      }
      return new Response(JSON.stringify(refusal), { status: 400 })
    })
    vi.stubGlobal("fetch", fetch)
    const client = new AuthClient(AUTH_URL, HEADERS)

    const { data, error } = await client.signInWithPasskey()

    expect(data.session).toBeNull()
    expect(error?.code).toBe("webauthn_verification_failed")
    expect((await client.getSession()).data.session).toBeNull()
  })

  it("reports a browser without WebAuthn support before sending a second request", async () => {
    vi.stubGlobal("navigator", { credentials: undefined })
    const fetch = stubFetchSequence(optionsResponse())
    const client = new AuthClient(AUTH_URL, HEADERS)

    const { data, error } = await client.signInWithPasskey()

    expect(data.session).toBeNull()
    expect(error?.message).toBe("Passkeys are not supported in this browser")
    expect(fetch.mock.calls).toHaveLength(1)
  })

  it("reports a cancelled prompt without sending the verify request", async () => {
    stubNavigator(async () => { throw new Error("The operation either timed out or was not allowed") })
    const fetch = stubFetchSequence(optionsResponse())
    const client = new AuthClient(AUTH_URL, HEADERS)

    const { data, error } = await client.signInWithPasskey()

    expect(data.session).toBeNull()
    expect(error?.message).toContain("not allowed")
    expect(fetch.mock.calls).toHaveLength(1)
  })
})
