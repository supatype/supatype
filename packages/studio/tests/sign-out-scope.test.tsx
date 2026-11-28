// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { MemoryRouter } from "react-router-dom"
import type { SupatypeClient } from "@supatype/client"
import { StudioAuthClientContext } from "../src/hooks/useAdminClient.js"
import { UserAccountMenu } from "../src/components/UserAccountMenu.js"
import { testClient } from "./support.js"

/**
 * Studio's sign-out used to send no scope, so the server applied `global` and ended the user's MCP
 * sessions and every other device. The menu's "Sign out" now ends this device only, and a separate
 * "Sign out everywhere" asks for the global scope.
 */

let root: Root | null = null
let container: HTMLElement

/** A real client and a recorder standing in for its `signOut`, so no network or storage is touched. */
function clientWithSignOut(): { client: SupatypeClient; signOut: ReturnType<typeof vi.fn> } {
  const client = testClient({ url: "http://127.0.0.1:1" })
  const signOut = vi.spyOn(client.auth, "signOut").mockResolvedValue({ error: null })
  return { client, signOut }
}

async function openMenu(client: SupatypeClient): Promise<void> {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(
      <MemoryRouter>
        <StudioAuthClientContext.Provider value={client}>
          <UserAccountMenu />
        </StudioAuthClientContext.Provider>
      </MemoryRouter>,
    )
  })
  const trigger = container.querySelector<HTMLButtonElement>("[aria-label='Account menu']")!
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, ctrlKey: false }))
  })
}

async function choose(label: string): Promise<void> {
  const item = Array.from(document.body.querySelectorAll<HTMLElement>("[role='menuitem']")).find(
    (el) => el.textContent?.trim() === label,
  )
  if (item === undefined) throw new Error(`no menu item "${label}"`)
  await act(async () => {
    item.click()
  })
}

afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  container.remove()
  vi.unstubAllGlobals()
})

describe("Studio sign-out scope", () => {
  it("Sign out ends this device only", async () => {
    const { client, signOut } = clientWithSignOut()
    await openMenu(client)
    await choose("Sign out")
    expect(signOut).toHaveBeenCalledTimes(1)
    expect(signOut).toHaveBeenCalledWith({ scope: "local" })
  })

  it("Sign out everywhere asks for the global scope", async () => {
    const { client, signOut } = clientWithSignOut()
    await openMenu(client)
    await choose("Sign out everywhere")
    expect(signOut).toHaveBeenCalledTimes(1)
    expect(signOut).toHaveBeenCalledWith({ scope: "global" })
  })
})
