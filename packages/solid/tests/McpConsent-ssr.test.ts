/**
 * `McpConsent` under server rendering. A Solid app on SolidStart renders the page in Node, where the
 * package resolves its server build, so the screen must come out as markup there and not throw for
 * want of a DOM. Run in a child process so Node resolves `@supatype/solid` by its own export
 * conditions, as an app's server does, rather than through the test runner's browser conditions.
 */

import { execFileSync } from "node:child_process"
import { beforeAll, describe, expect, it } from "vitest"

// Vitest runs a package's suite from the package directory.
const packageDir = process.cwd()

const script = `
import { createComponent } from "solid-js"
import { renderToString } from "solid-js/web"
import { McpConsent } from "@supatype/solid"

const request = { oauth: {}, authorizationId: "a1", serverName: "Acme Tasks" }
const render = (auth) => renderToString(() => createComponent(McpConsent, { request, auth, signIn: () => "sign in here" }))
console.log(JSON.stringify({ out: render({ state: "signed-out" }), loading: render({ state: "loading" }), signedIn: render({ state: "signed-in" }) }))
`

interface Rendered {
  out: string
  loading: string
  signedIn: string
}

function isRendered(value: unknown): value is Rendered {
  if (typeof value !== "object" || value === null) return false
  return ["out", "loading", "signedIn"].every((key) => key in value && typeof Object.getOwnPropertyDescriptor(value, key)?.value === "string")
}

describe("McpConsent server render", () => {
  let html: Rendered

  beforeAll(() => {
    const parsed: unknown = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd: packageDir, encoding: "utf8" }))
    if (!isRendered(parsed)) throw new Error("the child process did not print the three renders")
    html = parsed
  })

  it("shows the app's own sign-in while signed out", () => {
    expect(html.out).toContain("sign in here")
  })

  it("renders the loading notice as markup under the stable class name", () => {
    expect(html.loading).toContain("supatype-mcp-consent")
    expect(html.loading).toContain('data-state="loading"')
  })

  it("asks nothing of the auth server on the server: a signed-in render is the request check", () => {
    expect(html.signedIn).toContain('data-state="loading"')
  })
})
