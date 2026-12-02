/**
 * A script, a test or a server that imports `@supatype/svelte` in plain Node (no Svelte plugin) must
 * be able to, to call `createAuth` and the rest. So the built index may not pull in a `.svelte` file:
 * each component lives on its own subpath, such as `@supatype/svelte/mcp-consent`.
 */

import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { fileURLToPath, pathToFileURL } from "node:url"
import { describe, expect, it } from "vitest"

const index = fileURLToPath(new URL("../dist/index.js", import.meta.url))

describe("built package index", () => {
  it("imports in plain Node, without a Svelte plugin", () => {
    expect(existsSync(index), "run the package build first").toBe(true)
    const out = execFileSync(
      process.execPath,
      ["--input-type=module", "-e", `import(${JSON.stringify(pathToFileURL(index).href)}).then((m) => console.log(typeof m.createAuth))`],
      { encoding: "utf8" },
    )
    expect(out.trim()).toBe("function")
  })

  it("does not export McpConsent from the index", async () => {
    const mod: Record<string, unknown> = await import("../src/index.js")
    expect(mod["McpConsent"]).toBeUndefined()
  })
})
