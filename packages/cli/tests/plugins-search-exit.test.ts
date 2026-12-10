import { Command } from "commander"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { registerPlugins } from "../src/commands/plugins.js"

/**
 * `plugins search` printed "Search failed" (or the error it caught) and left the process exiting 0,
 * so a script read a registry that was down as a search that found nothing.
 */

async function search(): Promise<void> {
  const program = new Command().exitOverride()
  registerPlugins(program)
  await program.parseAsync(["node", "supatype", "plugins", "search", "money"])
}

beforeEach(() => {
  process.exitCode = undefined
  vi.spyOn(console, "log").mockImplementation(() => undefined)
  vi.spyOn(console, "error").mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  process.exitCode = undefined
})

describe("plugins search", () => {
  it("ends non-zero when the registry answers 502", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 502, statusText: "Bad Gateway" }))
    await search()
    expect(process.exitCode).toBe(1)
  })

  it("ends non-zero when the registry cannot be reached", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed")
    })
    await search()
    expect(process.exitCode).toBe(1)
  })

  it("ends zero when nothing matches", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ objects: [] }))
    await search()
    expect(process.exitCode).toBeUndefined()
  })
})
