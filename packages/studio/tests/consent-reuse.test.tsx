// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import React from "react"
import { ConsentNotice, ConsentPage, ConsentRefused, LinkAccountForm, OAuthConsentMissing } from "../src/index.js"
import { act, button, elementOf, findButton, isolateEachTest, mount, settle } from "./support.js"

/**
 * The consent screen's parts are exported for a host that runs its own flow (Cloud): the link form
 * with the way it links injected, the page frame, and a refusal whose Sign out is optional.
 */

isolateEachTest()

function type(container: ParentNode, name: string, value: string): void {
  const input = elementOf(container, `input[name="${name}"]`, HTMLInputElement)
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
  input.dispatchEvent(new Event("input", { bubbles: true }))
}

async function submit(container: ParentNode, email: string, password: string): Promise<void> {
  await act(() => {
    type(container, "email", email)
    type(container, "password", password)
  })
  await act(() => {
    elementOf(container, "form", HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  })
  await settle()
}

describe("LinkAccountForm with an injected link", () => {
  it("hands the trimmed email and the password to the host's link function", async () => {
    const link = vi.fn(async () => {})
    const { container } = await mount(<LinkAccountForm link={link} />)
    await submit(container, "  ada@example.com ", "pw")
    expect(link).toHaveBeenCalledExactlyOnceWith("ada@example.com", "pw")
  })

  it("shows why the host's link function refused, and lets the member try again", async () => {
    const link = vi.fn(async () => {
      throw new Error("That project login did not work")
    })
    const { container } = await mount(<LinkAccountForm link={link} />)
    await submit(container, "ada@example.com", "wrong")
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("That project login did not work")
    expect(button(container, "Link account").disabled).toBe(false)
  })

  it("uses Studio's words unless the host supplies its own, and shows Cancel only when asked", async () => {
    const plain = await mount(<LinkAccountForm link={async () => {}} />)
    expect(plain.container.textContent).toContain("Link your account to see this project's data")
    expect(findButton(plain.container, "Cancel")).toBeUndefined()

    const onCancel = vi.fn()
    const own = await mount(
      <LinkAccountForm
        link={async () => {}}
        framed={false}
        onCancel={onCancel}
        copy={{ heading: "Link first", description: "Sign in once.", submitLabel: "Link and continue" }}
      />,
    )
    expect(own.container.textContent).toContain("Link first")
    expect(own.container.textContent).toContain("Sign in once.")
    expect(own.container.textContent).not.toContain("Link your account to see")
    await act(() => button(own.container, "Cancel").click())
    expect(onCancel).toHaveBeenCalledOnce()
    expect(findButton(own.container, "Link and continue")).toBeDefined()
  })
})

describe("the consent frame", () => {
  it("offers Sign out only when the host passes one", async () => {
    const onRetry = vi.fn()
    const without = await mount(<ConsentRefused message="Expired" onRetry={onRetry} fullScreen={false} />)
    expect(without.container.querySelector('[role="alert"]')?.textContent).toBe("Expired")
    expect(findButton(without.container, "Sign out")).toBeUndefined()
    await act(() => button(without.container, "Try again").click())
    expect(onRetry).toHaveBeenCalledOnce()

    const onSignOut = vi.fn()
    const withOut = await mount(<ConsentRefused message="Expired" onRetry={onRetry} onSignOut={onSignOut} />)
    await act(() => button(withOut.container, "Sign out").click())
    expect(onSignOut).toHaveBeenCalledOnce()
  })

  it("centres on its own page by default, and leaves the page to the host with fullScreen false", async () => {
    const own = await mount(<ConsentPage>x</ConsentPage>)
    expect(own.container.querySelector(".min-h-screen")).not.toBeNull()
    const hosted = await mount(<ConsentPage fullScreen={false}>x</ConsentPage>)
    expect(hosted.container.querySelector(".min-h-screen")).toBeNull()
    expect(hosted.container.textContent).toBe("x")
  })

  it("says what is happening, or that there is no request", async () => {
    const notice = await mount(<ConsentNotice text="Checking this request..." fullScreen={false} />)
    expect(notice.container.textContent).toBe("Checking this request...")
    const missing = await mount(<OAuthConsentMissing fullScreen={false} />)
    expect(missing.container.textContent).toContain("No request to approve")
  })
})
