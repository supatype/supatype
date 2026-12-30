import { afterEach, describe, expect, it, vi } from "vitest"
import { SupatypeError } from "../../src/errors.js"
import type { OAuthApi } from "../../src/auth-oauth.js"
import { CALLBACK, REFUSED_ADDRESSES, api, found, refused, type Answered, type Looked } from "./consent-fixtures.js"

/**
 * What every framework's `McpConsent` owes the person at the screen, as rendered in a DOM.
 *
 * Shared by the Vue, Svelte and Solid suites, because the screens must show the same thing and
 * answer the same way; a copy per binding would let one drift. Not named `*.test.ts`, so vitest does
 * not collect it as a suite. The suite using it runs in a DOM environment.
 */

export type ConsentAuthState = "loading" | "signed-out" | "signed-in"

/** What a binding is asked to show. Its mount adapts these to the framework's own props. */
export interface ConsentMountProps {
  oauth: OAuthApi
  authorizationId: string
  serverName: string
  state: ConsentAuthState
  onSignOut: (() => Promise<void>) | undefined
  navigate: (url: string) => void
}

export interface ConsentMounted {
  container: HTMLElement
  unmount(): void
  /** Change who is signed in after the screen is up, when the framework lets a test do that. */
  setState?: (state: ConsentAuthState) => void
}

/** Draw the screen with the app's sign-in being a paragraph that reads "sign in here". */
export type MountConsent = (props: ConsentMountProps) => ConsentMounted

const ROOT = ".supatype-mcp-consent"
const part = (name: string): string => `${ROOT}__${name}`

export const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

function query(mounted: ConsentMounted, selector: string): HTMLElement {
  const match = mounted.container.querySelector<HTMLElement>(selector)
  if (match === null) throw new Error(`nothing matches ${selector} in: ${mounted.container.innerHTML}`)
  return match
}

async function press(mounted: ConsentMounted, name: string): Promise<void> {
  query(mounted, `button${part(name)}`).click()
  await settle()
}

export function describeConsentBinding(name: string, mount: MountConsent): void {
  const open: ConsentMounted[] = []
  afterEach(() => {
    for (const mounted of open.splice(0)) mounted.unmount()
    document.body.innerHTML = ""
  })

  async function show(lookup: Looked, over: Partial<ConsentMountProps> = {}, answer?: Answered) {
    const oauth = api(lookup, answer)
    const navigate = vi.fn()
    const mounted = mount({
      oauth,
      authorizationId: "auth-1",
      serverName: "Acme Tasks",
      state: "signed-in",
      onSignOut: undefined,
      navigate,
      ...over,
    })
    open.push(mounted)
    await settle()
    return { mounted, oauth, navigate, text: () => mounted.container.textContent ?? "" }
  }

  describe(`${name} McpConsent`, () => {
    it.each(["approve", "deny"])("shows an error, and stays, when %s is answered with an address it will not open", async (part) => {
      const url = REFUSED_ADDRESSES[0] ?? ""
      const { mounted, navigate, text } = await show(found(), {}, { data: { redirectUrl: url }, error: null })
      await press(mounted, part)
      expect(navigate).not.toHaveBeenCalled()
      expect(text()).toContain("This page will not open the address")
    })

    it("shows an error, and stays, when an approved request names an address it will not open", async () => {
      for (const url of REFUSED_ADDRESSES) {
        const { navigate, text } = await show({ data: { kind: "redirect", url }, error: null })
        expect(navigate).not.toHaveBeenCalled()
        expect(text()).toContain("This page will not open the address")
      }
    })

    it("names the client and the redirect host, with the full address apart", async () => {
      const { mounted, text } = await show(found())
      expect(text()).toContain("Claude wants to access Acme Tasks as ada@example.com")
      expect(query(mounted, part("client")).textContent).toBe("Claude")
      expect(query(mounted, part("host")).textContent).toBe("127.0.0.1:33333")
      expect(query(mounted, part("address")).textContent).toBe("http://127.0.0.1:33333/callback")
      expect(text()).toContain("Approve only a connection you started yourself")
    })

    it("shows an Unverified badge only for an app that registered itself", async () => {
      const verified = await show(found())
      expect(verified.mounted.container.querySelector(part("badge"))).toBeNull()
      const unverified = await show(found({ client: { id: "c1", name: "Claude", uri: "", logoUri: "", verified: false } }))
      expect(query(unverified.mounted, part("badge")).textContent).toBe("Unverified")
      expect(unverified.text()).toContain("registered itself")
    })

    it("identifies a metadata document client by the host of its client_id, with no Unverified badge", async () => {
      const cimd = { id: "https://app.example.com/oauth/client.json", name: "Example Agent", uri: "", logoUri: "", verified: false, registrationType: "metadata_document" } as const
      const { mounted, text } = await show(found({ client: cimd }))
      expect(query(mounted, part("identified-host")).textContent).toBe("app.example.com")
      expect(text()).toContain("Identified by app.example.com")
      expect(mounted.container.querySelector(part("badge"))).toBeNull()
      expect(text()).not.toContain("registered itself")
    })

    it("keeps the Unverified badge for a dynamic client and shows no identifying host", async () => {
      const dynamic = { id: "c1", name: "Claude", uri: "", logoUri: "", verified: false, registrationType: "dynamic" } as const
      const { mounted } = await show(found({ client: dynamic }))
      expect(query(mounted, part("badge")).textContent).toBe("Unverified")
      expect(mounted.container.querySelector(part("identified-host"))).toBeNull()
    })

    it("words the scopes, and shows one it does not know as it was written", async () => {
      const both = await show(found())
      expect(both.text()).toContain("Read and change your data")
      const read = await show(found({ scopes: ["mcp:read", "openid"] }))
      const items = Array.from(read.mounted.container.querySelectorAll(`${part("scopes")} li`)).map((li) => li.textContent)
      expect(items).toEqual(["Read your data", "openid"])
    })

    it("shows the app's sign-in while signed out and asks the auth server nothing", async () => {
      const { text, oauth } = await show(found(), { state: "signed-out" })
      expect(text()).toBe("sign in here")
      expect(oauth.getAuthorization).not.toHaveBeenCalled()
    })

    it("waits while the session is still loading", async () => {
      const { text, oauth } = await show(found(), { state: "loading" })
      expect(text()).toBe("Checking sign-in...")
      expect(oauth.getAuthorization).not.toHaveBeenCalled()
    })

    it("goes straight on when the request was already approved", async () => {
      const { navigate, text } = await show({ data: { kind: "redirect", url: CALLBACK }, error: null })
      expect(navigate).toHaveBeenCalledWith(CALLBACK)
      expect(text()).toBe("Sending you back to the app...")
    })

    it("approve asks the auth server and sends the browser where it says", async () => {
      const { mounted, oauth, navigate } = await show(found())
      await press(mounted, "approve")
      expect(oauth.approve).toHaveBeenCalledWith("auth-1")
      expect(oauth.deny).not.toHaveBeenCalled()
      expect(navigate).toHaveBeenCalledWith(CALLBACK)
    })

    it("deny asks the auth server and sends the browser where it says", async () => {
      const denied = "http://127.0.0.1:33333/callback?error=access_denied"
      const { mounted, oauth, navigate } = await show(found(), {}, { data: { redirectUrl: denied }, error: null })
      await press(mounted, "deny")
      expect(oauth.deny).toHaveBeenCalledWith("auth-1")
      expect(oauth.approve).not.toHaveBeenCalled()
      expect(navigate).toHaveBeenCalledWith(denied)
    })

    it("shows why an answer was refused, and does not navigate", async () => {
      const answer: Answered = { data: null, error: new SupatypeError({ message: "bad", status: 400 }) }
      const { mounted, navigate, text } = await show(found(), {}, answer)
      await press(mounted, "approve")
      expect(text()).toContain("already been answered")
      expect(navigate).not.toHaveBeenCalled()
    })

    it.each([
      [404, undefined, "expired, never existed, or was started by a different account"],
      [401, undefined, "Sign in again"],
      [undefined, undefined, "Could not reach the auth server"],
      [200, "unreadable_response", "could not read"],
      [500, undefined, "HTTP 500"],
    ])("explains a refused lookup (status %s, code %s)", async (status, code, words) => {
      const { text, navigate, mounted } = await show(refused(status, code))
      expect(text()).toContain(words)
      expect(query(mounted, "[role=alert]").textContent).toContain(words)
      expect(navigate).not.toHaveBeenCalled()
    })

    it("offers Sign out only when the host gave one, and Try again asks again", async () => {
      const without = await show(refused(401))
      expect(without.mounted.container.querySelector(part("sign-out"))).toBeNull()
      const onSignOut = vi.fn(() => Promise.resolve())
      const withOut = await show(refused(500), { onSignOut })
      await press(withOut.mounted, "sign-out")
      expect(onSignOut).toHaveBeenCalledOnce()
      await press(withOut.mounted, "retry")
      expect(withOut.oauth.getAuthorization).toHaveBeenCalledTimes(2)
    })

    it("carries no inline styles, so it works under a strict CSP", async () => {
      const { mounted } = await show(found({ client: { id: "c1", name: "Claude", uri: "https://claude.ai", logoUri: "", verified: false } }))
      expect(mounted.container.querySelectorAll("[style]")).toHaveLength(0)
      expect(mounted.container.querySelectorAll("style")).toHaveLength(0)
    })

    it("asks the auth server once someone signs in", async () => {
      const { mounted, oauth } = await show(found(), { state: "signed-out" })
      if (mounted.setState === undefined) return
      mounted.setState("signed-in")
      await settle()
      expect(oauth.getAuthorization).toHaveBeenCalledTimes(1)
      expect(mounted.container.textContent).toContain("Approve")
    })
  })
}
