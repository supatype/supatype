// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { LinkAccountForm, type LinkSignIn } from "../src/components/LinkAccountPrompt.js"
import { PASSWORD_ONLY } from "../src/lib/studio-sign-in.js"
import { elementOf } from "./support.js"

/**
 * A project user who signs in with GitHub, Google or SAML has no password to link with. The link
 * form can offer those sign-ins under its password form, built from the same pieces as Studio's own
 * login, and renders exactly as before when the host passes none.
 */

let root: Root | null = null
let container: HTMLElement

async function render(signIn?: LinkSignIn): Promise<void> {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(<LinkAccountForm link={async () => undefined} {...(signIn !== undefined && { signIn })} />)
  })
}

function methods(over: Partial<LinkSignIn["methods"]>): LinkSignIn["methods"] {
  return { ...PASSWORD_ONLY, ...over }
}

function signInWith(over: Partial<LinkSignIn["methods"]>): LinkSignIn & { withProvider: ReturnType<typeof vi.fn> } {
  const withProvider = vi.fn(async () => ({ error: null }))
  return { methods: methods(over), withProvider, withSSO: vi.fn(async () => ({ error: null })) }
}

function buttonTexts(): string[] {
  return Array.from(container.querySelectorAll("button")).map((b) => b.textContent ?? "")
}

afterEach(() => {
  act(() => root?.unmount())
  root = null
  container?.remove()
})

describe("the link form's other sign-in methods", () => {
  it("renders a button per provider, in Studio's words", async () => {
    await render(signInWith({ providers: ["github", "google"] }))
    expect(buttonTexts()).toEqual(expect.arrayContaining(["Continue with GitHub", "Continue with Google"]))
    expect(container.textContent).toContain("or")
  })

  it("renders no provider button and no divider when there are no providers", async () => {
    await render(signInWith({ providers: [] }))
    expect(buttonTexts().filter((t) => t.startsWith("Continue with"))).toEqual([])
    expect(container.textContent).not.toMatch(/\bor\b/)
  })

  it("renders the SSO form when SAML is on, and not when it is off", async () => {
    await render(signInWith({ sso: true }))
    expect(container.querySelector("#studio-login-sso-email")).not.toBeNull()
    expect(buttonTexts()).toContain("Sign in with SSO")
    act(() => root?.unmount())
    container.remove()
    await render(signInWith({ sso: false }))
    expect(container.querySelector("#studio-login-sso-email")).toBeNull()
  })

  it("calls withProvider with the provider that was clicked", async () => {
    const signIn = signInWith({ providers: ["github", "google"] })
    await render(signIn)
    const github = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Continue with GitHub")!
    await act(async () => {
      github.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    })
    expect(signIn.withProvider).toHaveBeenCalledTimes(1)
    expect(signIn.withProvider).toHaveBeenCalledWith("github")
  })

  it("shows the refusal a provider sign-in returns", async () => {
    const signIn = signInWith({ providers: ["github"] })
    signIn.withProvider.mockResolvedValue({ error: "GitHub turned that down" })
    await render(signIn)
    await act(async () => {
      elementOf(container, "button:not([type=submit])", HTMLButtonElement).click()
    })
    expect(container.textContent).toContain("GitHub turned that down")
  })

  it("renders exactly the password form when the host passes no sign-in methods", async () => {
    await render()
    expect(container.querySelectorAll("form")).toHaveLength(1)
    expect(buttonTexts()).toEqual(["Link account"])
  })
})
