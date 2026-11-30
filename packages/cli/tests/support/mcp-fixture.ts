import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach } from "vitest"

const SCHEMA = `import type { Model, UUID, Owner, Public } from "@supatype/types"

export type Post = Model<{
  id: UUID
  title: string
  authorId: UUID
}, {
  access: { read: Public; update: Owner<"authorId"> }
}>
`

const CONFIG = `export default {
  project: { name: "mcp-fixture" },
  database: { provider: "docker" },
  server: { mode: "dev" },
  app: { mode: "none" },
}
`

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** The files a fixture project may replace: its config and its schema. */
export interface FixtureFiles {
  config?: string
  schema?: string
}

/** A project folder with a config and a one-model schema (or the given files), removed after the test. */
export function fixtureProject(files: FixtureFiles = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "supatype-mcp-"))
  dirs.push(dir)
  mkdirSync(join(dir, "schema"))
  writeFileSync(join(dir, "supatype.config.ts"), files.config ?? CONFIG, "utf8")
  writeFileSync(join(dir, "schema", "index.ts"), files.schema ?? SCHEMA, "utf8")
  return dir
}
