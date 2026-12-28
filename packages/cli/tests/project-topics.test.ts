import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { projectHasTopics, projectMessaging } from "../src/project-topics.js"
import type { SupatypeProjectConfig } from "../src/project-config.js"

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const CONFIG: SupatypeProjectConfig = {
  project: { name: "acme" },
  database: { provider: "docker" },
  server: { mode: "dev" },
  app: { mode: "none" },
}

function projectWith(schema: string | null): string {
  const dir = mkdtempSync(join(tmpdir(), "supatype-topics-"))
  dirs.push(dir)
  if (schema !== null) {
    mkdirSync(join(dir, "schema"))
    writeFileSync(join(dir, "schema", "index.ts"), schema, "utf8")
  }
  return dir
}

const MODEL = `import type { Model, UUID, Topic, Queue, Public } from "@supatype/types"
export type Order = Model<{ id: UUID }, { access: { read: Public } }>
`

describe("projectHasTopics", () => {
  it("is true when the schema declares a topic", () => {
    const dir = projectWith(`${MODEL}export type T = Topic<"audit", { event: { actor: string } }>\n`)
    expect(projectHasTopics(dir, CONFIG)).toBe(true)
  })

  it("is false when it declares none", () => {
    expect(projectHasTopics(projectWith(MODEL), CONFIG)).toBe(false)
  })

  it("is false with no schema file", () => {
    expect(projectHasTopics(projectWith(null), CONFIG)).toBe(false)
  })

  it("is false for a schema that does not load, which push reports with the file and line", () => {
    expect(projectHasTopics(projectWith("export type = ="), CONFIG)).toBe(false)
  })
})

describe("projectMessaging", () => {
  it("says which of the two kinds the schema declares", () => {
    const queueOnly = projectWith(`${MODEL}export type Q = Queue<"mail", { message: { to: string } }>\n`)
    expect(projectMessaging(queueOnly, CONFIG)).toEqual({ topics: false, queues: true })
    const topicOnly = projectWith(`${MODEL}export type T = Topic<"audit", { event: { actor: string } }>\n`)
    expect(projectMessaging(topicOnly, CONFIG)).toEqual({ topics: true, queues: false })
  })

  it("declares neither with no schema file, or one that does not load", () => {
    expect(projectMessaging(projectWith(null), CONFIG)).toEqual({ topics: false, queues: false })
    expect(projectMessaging(projectWith("export type = ="), CONFIG)).toEqual({ topics: false, queues: false })
  })
})
