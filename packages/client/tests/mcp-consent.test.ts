/**
 * The consent state machine every binding's `McpConsent` is drawn from: look the request up, ask,
 * answer, and say why a call failed.
 */

import { describe, expect, it, vi } from "vitest"
import { SupatypeError } from "../src/errors.js"
import {
  consentHeadline,
  clientIdentity,
  clientTrust,
  consentRefusal,
  createConsentController,
  describeScopes,
  READ_SCOPE,
  WRITE_SCOPE,
  CONSENT_TEXT,
  redirectHost,
  type ConsentPhase,
} from "../src/mcp-consent.js"
import { ALLOWED_ADDRESSES, CALLBACK, REFUSED_ADDRESSES, api, authorization, found, refused } from "./helpers/consent-fixtures.js"

const client = (over: Partial<ReturnType<typeof authorization>["client"]>) => authorization({ client: { ...authorization().client, ...over } }).client

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

function started(oauth: ReturnType<typeof api>) {
  const navigate = vi.fn()
  const controller = createConsentController({ oauth, authorizationId: "auth-1", navigate })
  const seen: ConsentPhase["kind"][] = []
  controller.subscribe(() => seen.push(controller.phase().kind))
  return { controller, navigate, seen }
}

describe("the request", () => {
  it("looks the request up, then asks", async () => {
    const { controller, seen } = started(api(found()))
    controller.load()
    await settle()
    expect(seen).toEqual(["loading", "ask"])
    expect(controller.phase()).toMatchObject({ kind: "ask" })
  })

  it("goes straight on when the request was already approved", async () => {
    const { controller, navigate } = started(api({ data: { kind: "redirect", url: CALLBACK }, error: null }))
    controller.load()
    await settle()
    expect(navigate).toHaveBeenCalledWith(CALLBACK)
    expect(controller.phase().kind).toBe("leaving")
  })

  it("holds a lookup that threw as a refusal and reports it once", async () => {
    const oauth = api(found())
    oauth.getAuthorization = vi.fn(() => Promise.reject(new Error("boom")))
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const { controller } = started(oauth)
    controller.load()
    await settle()
    expect(controller.phase()).toEqual({ kind: "refused", message: "Something went wrong. Try again." })
    expect(log).toHaveBeenCalledOnce()
    log.mockRestore()
  })

  it("ignores a lookup that lands after dispose", async () => {
    const { controller, seen } = started(api(found()))
    controller.load()
    controller.dispose()
    await settle()
    expect(seen).toEqual(["loading"])
  })
})

describe("answering", () => {
  it("approve asks the auth server and sends the browser where it says", async () => {
    const oauth = api(found())
    const { controller, navigate } = started(oauth)
    controller.answer("approve")
    await settle()
    expect(oauth.approve).toHaveBeenCalledWith("auth-1")
    expect(oauth.deny).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith(CALLBACK)
  })

  it("deny asks the auth server and sends the browser where it says", async () => {
    const oauth = api(found())
    const { controller, navigate } = started(oauth)
    controller.answer("deny")
    await settle()
    expect(oauth.deny).toHaveBeenCalledWith("auth-1")
    expect(oauth.approve).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith(CALLBACK)
  })

  it("shows why an answer was refused and does not navigate", async () => {
    const oauth = api(found(), { data: null, error: new SupatypeError({ message: "bad", status: 400 }) })
    const { controller, navigate } = started(oauth)
    controller.answer("approve")
    await settle()
    expect(controller.phase()).toMatchObject({ kind: "refused" })
    expect(navigate).not.toHaveBeenCalled()
  })
})

describe("who the client is", () => {

  it("identifies a metadata document client by the host of its client_id and does not call it unverified", () => {
    const meta = client({ id: "https://app.example.com/oauth/client.json", name: "", verified: false, registrationType: "metadata_document" })
    expect(clientIdentity(meta)).toEqual({ host: "app.example.com", unverified: false })
  })

  it("keeps the unverified warning for a client that registered itself dynamically", () => {
    expect(clientIdentity(client({ verified: false, registrationType: "dynamic" }))).toEqual({ host: null, unverified: true })
  })

  it("does not warn about an administrator registered client", () => {
    expect(clientIdentity(client({ verified: true, registrationType: "manual" }))).toEqual({ host: null, unverified: false })
  })

  it("falls back to the verified flag when the server sends no registration type", () => {
    expect(clientIdentity(client({ verified: false }))).toEqual({ host: null, unverified: true })
    expect(clientIdentity(client({ verified: true }))).toEqual({ host: null, unverified: false })
  })

  it("gives the text back when a metadata document client_id is not a URL", () => {
    expect(clientIdentity(client({ id: "not a url", registrationType: "metadata_document" })).host).toBe("not a url")
  })

  it("names a nameless metadata document client by its host", () => {
    const meta = authorization({ client: client({ id: "https://app.example.com/c.json", name: "", registrationType: "metadata_document" }) })
    expect(consentHeadline(meta, "Acme").client).toBe("app.example.com")
  })
})

describe("clientTrust", () => {
  it("is verified for an administrator registered client", () => {
    expect(clientTrust(client({ verified: true, registrationType: "manual" }))).toBe("verified")
  })

  it("is identified for a metadata document client", () => {
    expect(clientTrust(client({ id: "https://app.example.com/c.json", registrationType: "metadata_document" }))).toBe("identified")
  })

  it("is unverified for a dynamically registered client", () => {
    expect(clientTrust(client({ verified: false, registrationType: "dynamic" }))).toBe("unverified")
  })

  it("follows the verified flag when the server sends no registration type", () => {
    expect(clientTrust(client({ verified: true }))).toBe("verified")
    expect(clientTrust(client({ verified: false }))).toBe("unverified")
  })

  it("has a label for each state beside the unverified one", () => {
    expect(CONSENT_TEXT.verifiedBadge).toBe("Verified")
    expect(CONSENT_TEXT.identifiedBadge).toBe("Identified by address")
  })
})

describe("the scope names", () => {
  it("are the ones the MCP server defines", () => {
    expect([READ_SCOPE, WRITE_SCOPE]).toEqual(["mcp:read", "mcp:write"])
  })
})

describe("the words", () => {
  it("words the scopes, with changing implying reading", () => {
    expect(describeScopes(["mcp:read"])).toEqual(["Read your data"])
    expect(describeScopes(["mcp:write"])).toEqual(["Read and change your data"])
    expect(describeScopes(["mcp:read", "mcp:write"])).toEqual(["Read and change your data"])
    expect(describeScopes(["mcp:read", "openid"])).toEqual(["Read your data", "openid"])
    expect(describeScopes([])).toEqual([])
  })

  it("reads the host from a redirect address, or gives the text back when it is not one", () => {
    expect(redirectHost("https://claude.ai/api/mcp/auth_callback")).toBe("claude.ai")
    expect(redirectHost("not a url")).toBe("not a url")
  })

  it("names the client, the server and the user", () => {
    expect(consentHeadline(authorization(), "Acme Tasks")).toEqual({ client: "Claude", rest: " wants to access Acme Tasks as ada@example.com" })
    const nameless = authorization({ client: { id: "c", name: "", uri: "", logoUri: "", verified: false } })
    expect(consentHeadline(nameless, "Acme").client).toBe("An application")
  })

  it.each([
    [404, undefined, "expired, never existed, or was started by a different account"],
    [400, undefined, "already been answered"],
    [401, undefined, "Sign in again"],
    [403, undefined, "Sign in again"],
    [500, undefined, "HTTP 500"],
    [undefined, undefined, "Could not reach the auth server"],
    [200, "unreadable_response", "could not read"],
  ])("explains status %s code %s", (status, code, words) => {
    const { error } = refused(status, code)
    if (!(error instanceof SupatypeError)) throw new Error("refused() must carry a SupatypeError")
    expect(consentRefusal(error)).toContain(words)
  })
})

describe("where the browser may be sent", () => {
  const redirect = (url: string) => api({ data: { kind: "redirect", url }, error: null })
  const answered = (url: string) => api(found(), { data: { redirectUrl: url }, error: null })

  it.each(ALLOWED_ADDRESSES)("goes on to %j", async (url) => {
    const { controller, navigate } = started(redirect(url))
    controller.load()
    await settle()
    expect(navigate).toHaveBeenCalledWith(url)
  })

  it.each(REFUSED_ADDRESSES)("stays when an approved request names %j", async (url) => {
    const { controller, navigate } = started(redirect(url))
    controller.load()
    await settle()
    expect(navigate).not.toHaveBeenCalled()
    expect(controller.phase()).toEqual({ kind: "refused", message: CONSENT_TEXT.badRedirect })
  })

  it.each(["approve", "deny"] as const)("stays when the answer to %s names a refused address", async (action) => {
    for (const url of REFUSED_ADDRESSES) {
      const { controller, navigate } = started(answered(url))
      controller.load()
      await settle()
      controller.answer(action)
      await settle()
      expect(navigate).not.toHaveBeenCalled()
      expect(controller.phase()).toEqual({ kind: "refused", message: CONSENT_TEXT.badRedirect })
    }
  })
})
