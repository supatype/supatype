/**
 * The project storage quota is checked again when an upload commits, under a project lock, so
 * concurrent uploads cannot each pass the pre-upload check and together exceed the quota.
 *
 * Needs Docker for Postgres. Without it the suite is skipped with a message.
 */
import { spawnSync } from "node:child_process"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import type pg from "pg"
import { connectWhenReady, dockerAvailable, provision, startPostgres } from "./support/stack.js"

if (!dockerAvailable) console.warn("[storage-quota-commit] Docker is not available: skipping the quota commit suite")

describe.skipIf(!dockerAvailable)("storage quota at commit", () => {
  let container = ""
  let admin: pg.Client
  let db: typeof import("../src/db.js")

  beforeAll(async () => {
    const pgStack = startPostgres()
    container = pgStack.container
    admin = await connectWhenReady(pgStack.url)
    await provision(admin)
    process.env["DATABASE_URL"] = pgStack.url
    process.env["JWT_SECRET"] = "quota-commit-test-secret-at-least-32-chars"
    process.env["STORAGE_QUOTA"] = "10"
    db = await import("../src/db.js")
    await db.ensureSchema()
  })

  beforeEach(async () => {
    await admin.query("TRUNCATE storage.objects")
  })

  afterAll(async () => {
    await db?.closePool().catch(() => undefined)
    await admin?.end().catch(() => undefined)
    if (container) spawnSync("docker", ["rm", "-f", container], { stdio: "ignore" })
  })

  const service = { role: "service_role" } as const
  const write = (name: string): { bucketId: string; name: string; metadata: Record<string, unknown> } => ({
    bucketId: "loose",
    name,
    metadata: { mimetype: "text/plain", size: 8 },
  })

  it("refuses a commit that would exceed the quota", async () => {
    expect((await db.commitUploadAs(service, write("first"), false, "v1")).outcome).toBe("written")

    const second = await db.commitUploadAs(service, write("second"), false, "v2")
    expect(second).toEqual({ outcome: "over_quota", usage: 8, quota: 10 })
    const rows = await admin.query("SELECT name FROM storage.objects WHERE name = 'second'")
    expect(rows.rows).toEqual([])
  })

  it("allows an overwrite that fits once the replaced object is subtracted", async () => {
    expect((await db.commitUploadAs(service, write("same"), false, "v1")).outcome).toBe("written")
    expect((await db.commitUploadAs(service, write("same"), true, "v2")).outcome).toBe("written")
  })

  it("serialises concurrent commits so only what fits is written", async () => {
    const results = await Promise.all([
      db.commitUploadAs(service, write("one"), false, "v1"),
      db.commitUploadAs(service, write("two"), false, "v2"),
    ])
    expect(results.map((result) => result.outcome).sort()).toEqual(["over_quota", "written"])
    expect(results.find((result) => result.outcome === "over_quota")).toEqual({
      outcome: "over_quota",
      usage: 8,
      quota: 10,
    })
    const rows = await admin.query<{ total: string }>(
      "SELECT COALESCE(SUM((metadata->>'size')::bigint), 0)::text AS total FROM storage.objects",
    )
    expect(rows.rows[0]?.total).toBe("8")
  })
})
