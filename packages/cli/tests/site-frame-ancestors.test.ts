import { describe, expect, it } from "vitest"
import { renderSelfHostCompose } from "../src/self-host-compose.js"
import { validateProjectConfig, type SupatypeProjectConfig } from "../src/project-config.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"

/**
 * `site.frameAncestors` on self-host: the sites whose pages may frame the served one, besides itself
 * and Studio. The config list reaches the server through the compose file, and
 * SUPATYPE_SITE_FRAME_ANCESTORS in `.env` adds to it rather than replacing it.
 */
const config = (site?: unknown): SupatypeProjectConfig =>
  validateProjectConfig(
    {
      project: { name: "acme" },
      server: { mode: "standalone" as const },
      app: { mode: "none" as const },
      database: { provider: "docker" as const },
      versions: { postgres: "17.2", deno: DENO_RELEASE_PIN },
      ...(site !== undefined && { site }),
    },
    "supatype.config.ts",
  )

function serverLine(compose: string): string | undefined {
  const block = /^ {2}server:\n([\s\S]*?)(?=^ {2}[a-z][a-z-]*:\n)/m.exec(compose)?.[1] ?? ""
  return block.split("\n").find((l) => l.trim().startsWith("SUPATYPE_SITE_FRAME_ANCESTORS:"))?.trim()
}

describe("site.frameAncestors", () => {
  it("renders the configured sites, normalised, ahead of whatever .env adds", () => {
    const compose = renderSelfHostCompose(config({ frameAncestors: ["https://Partner.example.com/", "http://localhost:5173"] }))
    expect(serverLine(compose)).toBe(
      'SUPATYPE_SITE_FRAME_ANCESTORS: "https://partner.example.com,http://localhost:5173,${SUPATYPE_SITE_FRAME_ANCESTORS:-}"',
    )
  })

  it("leaves the environment's list alone when the config names none", () => {
    for (const site of [undefined, {}, { frameAncestors: [] }]) {
      expect(serverLine(renderSelfHostCompose(config(site)))).toBe(
        'SUPATYPE_SITE_FRAME_ANCESTORS: "${SUPATYPE_SITE_FRAME_ANCESTORS:-}"',
      )
    }
  })

  it("refuses an entry that is not an origin, or *, when the config is read", () => {
    for (const bad of ["partner.example.com", "https://partner.example.com/path", "ftp://x.example", "https://a;script-src", "https://a.example\nX: y", 42, ""]) {
      expect(() => config({ frameAncestors: [bad] }), String(bad)).toThrow(/site\.frameAncestors/)
    }
    expect(() => config({ frameAncestors: "https://x.example" })).toThrow(/site\.frameAncestors/)
    expect(() => config({ frameAncestors: ["*", "https://x.example:8443"] })).not.toThrow()
  })

  it("refuses more than 50 sites, a key it does not know and a site that is not an object", () => {
    const sites = (count: number): string[] => Array.from({ length: count }, (_, i) => `https://s${i}.example`)
    expect(() => config({ frameAncestors: sites(50) })).not.toThrow()
    expect(() => config({ frameAncestors: sites(51) })).toThrow(/at most 50/)
    expect(() => config({ frameAncestor: [] })).toThrow(/site\.frameAncestor/)
    expect(() => config([])).toThrow(/site must be an object/)
  })
})
