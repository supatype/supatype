import { describe, expect, it } from "vitest"
import { buildKongDeclarative } from "../src/kong-config.js"
import { runtimeRouteSpec } from "../src/runtime-routes.js"

/** The three prefixes the server's integrations service answers, sent to it by self-host Kong. */
const PREFIXES = [
  { name: "events-v1", path: "/events/v1/" },
  { name: "integrations-v1", path: "/integrations/v1/" },
  { name: "erasure-v1", path: "/erasure/v1/" },
] as const

describe("integration routes", () => {
  it.each(PREFIXES)("sends $path to the server with the path kept", ({ name, path }) => {
    const route = runtimeRouteSpec({ unifiedGateway: true }).find((candidate) => candidate.name === name)
    expect(route?.paths).toEqual([path])
    expect(route?.serviceUrl).toBe("http://server:9999")
    expect(route?.stripPath).toBe(false)
  })

  it("renders them in the self-host Kong file, ahead of the app's catch-all", () => {
    const kong = buildKongDeclarative({ unifiedGateway: true })
    const catchAll = kong.indexOf("name: app-root")
    for (const { name } of PREFIXES) {
      const at = kong.indexOf(`name: ${name}`)
      expect(at).toBeGreaterThan(-1)
      expect(at).toBeLessThan(catchAll)
    }
  })

  it("leaves a platform's own signature to the server: no API key plugin on the events route", () => {
    const kong = buildKongDeclarative({ unifiedGateway: true })
    const block = kong.slice(kong.indexOf("name: events-v1"), kong.indexOf("name: integrations-v1"))
    expect(block).toContain("/events/v1/")
    expect(block).not.toContain("key-auth")
  })
})
