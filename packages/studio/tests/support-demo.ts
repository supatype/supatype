import { vi } from "vitest"
import { DEMO_PICTURES } from "../src/demo/pictures.js"

/** What the Galley demo suites share: the only requests the demo is allowed to make. */

const bundled = new Set(DEMO_PICTURES.map((p) => p.url))

/** Serves the pictures that ship with the demo and rejects everything else. Returns every address asked for. */
export function stubDemoFetch(): string[] {
  const asked: string[] = []
  vi.stubGlobal("fetch", async (input: unknown) => {
    asked.push(String(input))
    if (!bundled.has(String(input))) throw new Error("the demo must not make a request")
    return new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } })
  })
  return asked
}

/** The addresses among `asked` that are not the demo's own pictures. */
export function outsideRequests(asked: readonly string[]): string[] {
  return asked.filter((url) => !bundled.has(url))
}
