import { strict as assert } from "node:assert"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test, describe, before, after, beforeEach } from "node:test"
import { dataString, jsonObject, request, startServer, type ControlPlaneServer } from "./helpers.js"

/**
 * Content rebuilds on self-host: a deployment keeps the rebuild it was made for, finalize tells the
 * project server it is live, and the five site/rebuilds routes relay to the server's admin routes.
 */

const PROJECT = "test-project"
const SERVICE_KEY = "service-role-key-for-tests"
const REBUILD_ID = "0f9c2c1e-6a1b-4f43-9d1e-2b6f3c1d8a77"

interface Seen {
  method: string
  path: string
  headers: IncomingMessage["headers"]
  body: string
}

/** What the fake project server answers to every request. */
interface Answer {
  status: number
  body: unknown
}

/** A fake project server that records what reached it and answers with `answer`. */
function fakeServer(answer: { current: Answer }): Promise<{ server: Server; url: string; seen: Seen[] }> {
  const seen: Seen[] = []
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    req.on("data", (c: Buffer) => chunks.push(c))
    req.on("end", () => {
      seen.push({ method: req.method ?? "", path: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks).toString() })
      res.writeHead(answer.current.status, { "Content-Type": "application/json" })
      res.end(JSON.stringify(answer.current.body))
    })
  })
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address()
      const port = typeof addr === "object" && addr ? addr.port : 0
      resolve({ server, url: `http://127.0.0.1:${port}`, seen })
    })
  })
}

describe("site rebuilds on self-host", () => {
  let baseUrl: string
  let control: ControlPlaneServer
  let tmp: string
  let fake: Awaited<ReturnType<typeof fakeServer>>
  const answer: { current: Answer } = { current: { status: 200, body: { data: {} } } }

  before(async () => {
    tmp = mkdtempSync(join(tmpdir(), "sh-rebuild-test-"))
    process.env["SUPATYPE_PROJECT_ROOT"] = tmp
    process.env["SUPATYPE_PROJECT_REF"] = PROJECT
    process.env["SUPATYPE_DEPLOYMENTS_DIR"] = join(tmp, ".supatype", "deployments")
    process.env["SUPATYPE_STATIC_ROOT"] = join(tmp, "dist")
    process.env["SUPATYPE_SERVICE_ROLE_KEY"] = SERVICE_KEY
    fake = await fakeServer(answer)
    process.env["SUPATYPE_SERVER_URL"] = fake.url
    ;({ server: control, baseUrl } = await startServer())
  })

  after(() => {
    control.close()
    fake.server.close()
    rmSync(tmp, { recursive: true, force: true })
    for (const name of ["SUPATYPE_PROJECT_ROOT", "SUPATYPE_PROJECT_REF", "SUPATYPE_DEPLOYMENTS_DIR", "SUPATYPE_STATIC_ROOT", "SUPATYPE_SERVICE_ROLE_KEY", "SUPATYPE_SERVER_URL"]) {
      delete process.env[name]
    }
  })

  beforeEach(() => {
    fake.seen.length = 0
    answer.current = { status: 200, body: { data: {} } }
    process.env["SUPATYPE_SERVER_URL"] = fake.url
  })

  async function create(rebuildId?: unknown): Promise<{ status: number; id: string; json: Record<string, unknown> }> {
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/deployments`, {
      files: [{ path: "index.html", content: "<html></html>" }],
      ...(rebuildId !== undefined && { rebuildId }),
    })
    return { status: res.status, id: res.status === 201 ? dataString(res.json, "id") : "", json: res.json }
  }

  function metaOf(id: string): Record<string, unknown> {
    return jsonObject(JSON.parse(readFileSync(join(tmp, ".supatype", "deployments", id, "meta.json"), "utf8")))
  }

  test("create keeps a rebuildId in meta.json, and none without one", async () => {
    const withId = await create(REBUILD_ID)
    assert.equal(withId.status, 201)
    assert.equal(metaOf(withId.id)["rebuildId"], REBUILD_ID)
    const without = await create()
    assert.equal("rebuildId" in metaOf(without.id), false)
  })

  test("create refuses a rebuildId that is not a UUID", async () => {
    for (const bad of ["not-a-uuid", 7, "../x"]) {
      const res = await create(bad)
      assert.equal(res.status, 400)
      assert.equal(res.json["error"], "invalid_rebuild_id")
    }
  })

  test("finalize calls the server once with the service key and the version", async () => {
    const { id } = await create(REBUILD_ID)
    const fin = await request(baseUrl, "POST", `/projects/${PROJECT}/deployments/${id}/finalize`)
    assert.equal(fin.status, 200)
    assert.equal(fake.seen.length, 1)
    const call = fake.seen[0]!
    assert.equal(call.method, "POST")
    assert.equal(call.path, `/admin/site-rebuilds/${REBUILD_ID}/deployed`)
    assert.equal(call.headers["authorization"], `Bearer ${SERVICE_KEY}`)
    assert.deepEqual(JSON.parse(call.body), { version: id })
  })

  test("finalize without a rebuildId calls nothing", async () => {
    const { id } = await create()
    const fin = await request(baseUrl, "POST", `/projects/${PROJECT}/deployments/${id}/finalize`)
    assert.equal(fin.status, 200)
    assert.equal(fake.seen.length, 0)
  })

  test("finalize ignores a 404 and still succeeds on 500", async () => {
    for (const status of [404, 500]) {
      answer.current = { status, body: { error: "x" } }
      const { id } = await create(REBUILD_ID)
      const fin = await request(baseUrl, "POST", `/projects/${PROJECT}/deployments/${id}/finalize`)
      assert.equal(fin.status, 200)
      assert.equal(dataString(fin.json, "status"), "live")
    }
  })

  test("finalize still succeeds when the server is down", async () => {
    process.env["SUPATYPE_SERVER_URL"] = "http://127.0.0.1:1"
    const { id } = await create(REBUILD_ID)
    const fin = await request(baseUrl, "POST", `/projects/${PROJECT}/deployments/${id}/finalize`)
    assert.equal(fin.status, 200)
    assert.equal(dataString(fin.json, "status"), "live")
  })

  test("finalize still succeeds when the server address is not configured", async () => {
    delete process.env["SUPATYPE_SERVER_URL"]
    const { id } = await create(REBUILD_ID)
    const fin = await request(baseUrl, "POST", `/projects/${PROJECT}/deployments/${id}/finalize`)
    assert.equal(fin.status, 200)
  })

  test("the five proxies relay to the server's admin routes with status and body unchanged", async () => {
    const cases: Array<[string, string, string, string]> = [
      ["GET", "/site/rebuilds?limit=5", "GET", "/admin/site-rebuilds?limit=5"],
      ["GET", `/site/rebuilds/${REBUILD_ID}`, "GET", `/admin/site-rebuilds/${REBUILD_ID}`],
      ["POST", "/site/rebuilds", "POST", "/admin/site-rebuilds"],
      ["POST", "/site/rebuilds/test", "POST", "/admin/site-rebuilds/test"],
      ["POST", "/site/rebuilds/resume", "POST", "/admin/site-rebuilds/resume"],
    ]
    for (const [method, path, upMethod, upPath] of cases) {
      fake.seen.length = 0
      answer.current = { status: 202, body: { data: { path } } }
      const res = await request(baseUrl, method, `/projects/${PROJECT}${path}`, method === "POST" ? {} : undefined)
      assert.equal(res.status, 202, path)
      assert.deepEqual(res.json, { data: { path } })
      assert.equal(fake.seen.length, 1, path)
      assert.equal(fake.seen[0]!.method, upMethod)
      assert.equal(fake.seen[0]!.path, upPath)
      assert.equal(fake.seen[0]!.headers["authorization"], `Bearer ${SERVICE_KEY}`)
    }
  })

  test("a server refusal passes through, and an unreachable server is a 502", async () => {
    answer.current = { status: 409, body: { error: "no_target", message: "none" } }
    const refused = await request(baseUrl, "POST", `/projects/${PROJECT}/site/rebuilds`, {})
    assert.equal(refused.status, 409)
    assert.equal(refused.json["error"], "no_target")
    process.env["SUPATYPE_SERVER_URL"] = "http://127.0.0.1:1"
    const down = await request(baseUrl, "GET", `/projects/${PROJECT}/site/rebuilds`)
    assert.equal(down.status, 502)
    assert.equal(down.json["error"], "gateway_unreachable")
  })

  test("an id that could reshape the path is a 404 and reaches nothing", async () => {
    const res = await request(baseUrl, "GET", `/projects/${PROJECT}/site/rebuilds/a%2F..%2Fb`)
    assert.equal(res.status, 404)
    assert.equal(fake.seen.length, 0)
  })
})
