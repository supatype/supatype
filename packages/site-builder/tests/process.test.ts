import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { runCliBuild, runInstall } from "../src/process.js"

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A stand-in command that writes the NODE_ENV it was given and its arguments to `seen`. */
function recorder(): { command: string; dir: string; seen: () => string } {
  const dir = mkdtempSync(join(tmpdir(), "supatype-process-"))
  roots.push(dir)
  const command = join(dir, "recorder")
  writeFileSync(command, '#!/bin/sh\nprintf "%s %s" "$NODE_ENV" "$*" > seen\n')
  chmodSync(command, 0o755)
  return { command, dir, seen: () => readFileSync(join(dir, "seen"), "utf8") }
}

// The stand-in is a shell script, and the builder only ever runs in its Linux image.
describe.skipIf(process.platform === "win32")("NODE_ENV for each step", () => {
  const env = { ...process.env, NODE_ENV: "production" }

  it("installs development dependencies, which every package manager skips under production", async () => {
    const { command, dir, seen } = recorder()
    await runInstall({ packageManager: command, appDir: dir, env, secrets: [], locked: false })
    expect(seen()).toBe("development install")
  })

  it("still builds the site for production", async () => {
    const { command, dir, seen } = recorder()
    await runCliBuild(command, dir, ["astro", "build"], env, [])
    expect(seen()).toBe("production build -- astro build")
  })
})
