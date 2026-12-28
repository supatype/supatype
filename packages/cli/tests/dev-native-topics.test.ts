import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { runSchemaPush } from "../src/commands/dev.js"
import type { SupatypeProjectConfig } from "../src/project-config.js"
import { projectConfig } from "./support/project-config.js"

/**
 * pg_topics is built into the Linux and macOS native archives, but pgrx has no Windows target, so
 * the Windows archive has no pg_topics. A schema that declares a Topic there failed deep in the
 * push on a missing extension. Native dev now refuses it first and names the Docker provider.
 */
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const SCHEMA = [
  `import type { Model, UUID, Topic, Role } from "@supatype/types"`,
  `export type Lot = Model<{ id: UUID }>`,
  `export type Orders = Topic<"orders", {`,
  `  event: { orderId: UUID }`,
  `  access: { publish: Role<"api">, subscribe: Role<"worker"> }`,
  `}>`,
  ``,
].join("\n")

const QUEUE_SCHEMA = [
  `import type { Model, UUID, Queue } from "@supatype/types"`,
  `export type Lot = Model<{ id: UUID }>`,
  `export type Mail = Queue<"mail", { message: { to: string } }>`,
  ``,
].join("\n")

function project(schema: string = SCHEMA): { cwd: string; schemaPath: string; config: SupatypeProjectConfig } {
  const cwd = mkdtempSync(join(tmpdir(), "supatype-dev-native-topics-"))
  dirs.push(cwd)
  mkdirSync(join(cwd, ".supatype"), { recursive: true })
  const schemaPath = join(cwd, "schema.ts")
  writeFileSync(schemaPath, schema, "utf8")
  const config = projectConfig({ project: { name: "p" }, database: { provider: "native" } })
  return { cwd, schemaPath, config }
}

describe("native dev's schema push with a Topic", () => {
  it("refuses it before any engine runs when the native Postgres has no pg_topics", async () => {
    const { cwd, schemaPath, config } = project()
    await expect(
      runSchemaPush({ cwd, engineBin: "/nonexistent/engine", schemaPath, dbURL: "postgres://x", config, topicsAvailable: false }),
    ).rejects.toThrow(/declares 1 topic, and this platform's native Postgres has no pg_topics.*database: \{ provider: "docker" \}/s)
  })

  it("goes on to the engine when the native Postgres has pg_topics", async () => {
    const { cwd, schemaPath, config } = project()
    await expect(
      runSchemaPush({ cwd, engineBin: "/nonexistent/engine", schemaPath, dbURL: "postgres://x", config, topicsAvailable: true }),
    ).rejects.not.toThrow(/has no pg_topics/)
  })
})

describe("native dev's schema push with a Queue and no Topic", () => {
  it("is refused the same way, since a queue runs on pg_topics", async () => {
    const { cwd, schemaPath, config } = project(QUEUE_SCHEMA)
    await expect(
      runSchemaPush({ cwd, engineBin: "/nonexistent/engine", schemaPath, dbURL: "postgres://x", config, topicsAvailable: false }),
    ).rejects.toThrow(/declares 1 queue, and this platform's native Postgres has no pg_topics/)
  })
})
