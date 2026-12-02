/**
 * `ConnectedApps` under server rendering. A Solid app on SolidStart renders the page in Node, where
 * the package resolves its server build, so the screen must come out as markup there and not throw
 * for want of a DOM, and must ask the auth server for nothing. Run in a child process so Node
 * resolves `@supatype/solid` by its own export conditions, as an app's server does.
 */

import { execFileSync } from "node:child_process"
import { beforeAll, describe, expect, it } from "vitest"

// Vitest runs a package's suite from the package directory.
const packageDir = process.cwd()

const script = `
import { createComponent } from "solid-js"
import { renderToString } from "solid-js/web"
import { ConnectedApps } from "@supatype/solid"

let asked = 0
const ask = () => { asked++; return new Promise(() => undefined) }
const api = { oauth: { listGrants: ask, revokeGrant: ask }, mcpKeys: { list: ask, create: ask, revoke: ask } }
const html = renderToString(() => createComponent(ConnectedApps, { api }))
console.log(JSON.stringify({ html, asked }))
`

describe("ConnectedApps server render", () => {
  let rendered: { html: string; asked: number }

  beforeAll(() => {
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd: packageDir, encoding: "utf8" })
    const parsed: unknown = JSON.parse(out)
    if (typeof parsed !== "object" || parsed === null) throw new Error("the child process printed no object")
    const html = Object.getOwnPropertyDescriptor(parsed, "html")?.value
    const asked = Object.getOwnPropertyDescriptor(parsed, "asked")?.value
    if (typeof html !== "string" || typeof asked !== "number") throw new Error(`unexpected output: ${out}`)
    rendered = { html, asked }
  }, 60_000)

  it("renders under the stable class name instead of throwing", () => {
    expect(rendered.html).toContain("supatype-connected-apps")
    expect(rendered.html).toContain('data-state="loading"')
  })

  it("asks the auth server for nothing on the server", () => {
    expect(rendered.asked).toBe(0)
  })
})
