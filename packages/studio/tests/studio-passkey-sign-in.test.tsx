// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { createClient } from "@supatype/client"
import { StudioAccessGate } from "../src/components/StudioAccessGate.js"

/**
 * Studio's sign-in offers passkey sign-in when the auth server reports passkeys enabled, runs the
 * client's discoverable WebAuthn ceremony, and then checks for a Studio role like password sign-in.
 */

const API = "http://localhost:18540"
const STORAGE_KEY = "supatype.auth.session"

const TOKEN = {
  access_token: "header.eyJleHAiOjQxMDI0NDQ4MDB9.sig",
  refresh_token: "refresh",
  token_type: "bearer",
  expires_in: 3600,
  user: { id: "passkey-user", email: "admin@example.com", app_metadata: {}, user_metadata: {}, created_at: "", updated_at: "" },
}

interface Seen {
  url: string
  method: string
  body?: unknown
}

let root: Root | null = null
let container: HTMLElement
let seen: Seen[] = []

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

function buffer(value: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(value)
  const result = new ArrayBuffer(encoded.length)
  new Uint8Array(result).set(encoded)
  return result
}

function stubAuthenticator() {
  const get = vi.fn(async (_options: CredentialRequestOptions) => ({
    id: "cred-1",
    rawId: buffer("cred-1"),
    type: "public-key",
    clientExtensionResults: {},
    response: {
      clientDataJSON: buffer("client-data"),
      authenticatorData: buffer("auth-data"),
      signature: buffer("signature"),
      userHandle: buffer("passkey-user"),
    },
  }))
  vi.stubGlobal("navigator", { credentials: { get } })
  return get
}

function serve(settings: object = { external: { email: true }, passkeys_enabled: true }, verifyRefusal: object | null = null): void {
  seen = []
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
    seen.push({ url, method: init?.method ?? "GET", ...(body !== undefined && { body }) })
    if (url === `${API}/auth/v1/settings`) return json(settings)
    if (url === `${API}/auth/v1/passkeys/authentication/options`) {
      return json({
        challenge_id: "challenge-1",
        expires_at: 123,
        options: { publicKey: { challenge: "Y2hhbGxlbmdl", rpId: "localhost", userVerification: "preferred" } },
      })
    }
    if (url === `${API}/auth/v1/passkeys/authentication/verify`) {
      return verifyRefusal === null ? json(TOKEN) : json(verifyRefusal, 400)
    }
    if (url === `${API}/studio/auth/verify`) return json({ allowed: true })
    return json({ error: "unexpected" }, 404)
  })
}

async function mount(): Promise<void> {
  const authClient = createClient({ url: API, anonKey: "anon-key", auth: { storageKey: STORAGE_KEY } })
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () =>
    root!.render(
      <StudioAccessGate apiBaseUrl={API} anonKey="anon-key" authClient={authClient}>
        {() => <p>Studio is open</p>}
      </StudioAccessGate>,
    ),
  )
  for (let i = 0; i < 10; i++) await act(async () => {})
}

function button(text: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll("button")].find((b) => b.textContent === text)
}

async function clickPasskey(): Promise<void> {
  await act(async () => button("Sign in with a passkey")?.click())
  for (let i = 0; i < 8; i++) await act(async () => {})
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  document.cookie = "st-auth-token=; Max-Age=0; path=/"
  window.history.replaceState(null, "", "/studio/")
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  container.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("Studio passkey sign-in", () => {
  it("offers the passkey button only when the auth server reports passkeys enabled", async () => {
    serve({ external: { email: true }, passkeys_enabled: false })
    await mount()
    expect(button("Sign in with a passkey")).toBeUndefined()
  })

  it("runs the discoverable passkey ceremony and opens Studio after the role check", async () => {
    const get = stubAuthenticator()
    serve()
    await mount()

    const passkey = button("Sign in with a passkey")
    expect(passkey).toBeDefined()
    await clickPasskey()

    expect(get).toHaveBeenCalledTimes(1)
    const request = get.mock.calls[0]?.[0]
    expect(request?.publicKey?.rpId).toBe("localhost")
    expect(request?.publicKey?.allowCredentials).toBeUndefined()

    const optionsCall = seen.find((r) => r.url === `${API}/auth/v1/passkeys/authentication/options`)
    expect(optionsCall?.method).toBe("POST")
    expect(optionsCall?.body).toEqual({})

    const verifyCall = seen.find((r) => r.url === `${API}/auth/v1/passkeys/authentication/verify`)
    expect(verifyCall?.body).toMatchObject({
      challenge_id: "challenge-1",
      credential_response: {
        id: "cred-1",
        type: "public-key",
        response: {
          clientDataJSON: Buffer.from("client-data").toString("base64url"),
          authenticatorData: Buffer.from("auth-data").toString("base64url"),
          signature: Buffer.from("signature").toString("base64url"),
          userHandle: Buffer.from("passkey-user").toString("base64url"),
        },
      },
    })

    expect(seen.some((r) => r.url === `${API}/studio/auth/verify`)).toBe(true)
    expect(container.textContent).toContain("Studio is open")
  })

  it("shows the refusal when verify fails and keeps the sign-in page", async () => {
    stubAuthenticator()
    serve({ external: { email: true }, passkeys_enabled: true }, { code: 400, error_code: "webauthn_verification_failed", msg: "Credential verification failed" })
    await mount()

    await clickPasskey()

    expect(container.textContent).toContain("Credential verification failed")
    expect(container.textContent).not.toContain("Studio is open")
  })
})
