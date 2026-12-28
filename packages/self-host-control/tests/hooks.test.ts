import { strict as assert } from "node:assert"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { after, before, beforeEach, describe, test, type TestContext } from "node:test"
import { isJsonObject, workerLoadsFile } from "@supatype/shared"
import { dataOf, fakeDocker, request, startServer, type ControlPlaneServer, type FakeDocker } from "./helpers.js"
import { setFileReaderForTests, setFileWriterForTests } from "../src/deploy-files.js"

/**
 * Local test round 4 (N23): `supatype push` to a project linked to a self-host stack applied the
 * schema, then posted its hooks to `/projects/:ref/hooks/deploy`, which the control plane did not
 * have: `Route not found`. The route takes the body the CLI sends Cloud, writes the handlers where
 * the stack's worker serves hooks from, and the hook map into the manifest the server reads.
 */
const PROJECT = "test-project"

/** What the CLI sends: handlers flattened, the generated adapter as `_supatype-hooks`. */
const ADAPTER = { name: "_supatype-hooks", source: "export const hook = (handler) => handler\n" }
const TAG_NOTE = {
  name: "tag-note",
  source: 'import { hook } from "./_supatype-hooks.ts"\nexport default hook(async () => ({}))\n',
}
const MAP = { note: { beforeChange: { function: "tag-note", timeout: 5000, onUnavailable: "reject" } } }

function tree(dir: string, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const rel = `${prefix}${d.name}`
    return d.isDirectory() ? [rel, ...tree(join(dir, d.name), `${rel}/`)] : [rel]
  })
}

/** The names in an answer's `refused`. */
function refusedNames(json: Record<string, unknown>): string[] {
  const refused = dataOf(json)["refused"]
  if (!Array.isArray(refused)) return []
  return refused.map((entry: unknown) => (isJsonObject(entry) && typeof entry["name"] === "string" ? entry["name"] : "")).sort()
}

function manifest(projectDir: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(join(projectDir, ".supatype", "manifest.json"), "utf8"))
  if (!isJsonObject(parsed)) assert.fail("the manifest is not a JSON object")
  return parsed
}

describe("hooks deploy route", () => {
  let baseUrl: string
  let server: ControlPlaneServer
  let tmp: string
  let projectDir: string
  let docker: FakeDocker

  before(async () => {
    tmp = mkdtempSync(join(tmpdir(), "sh-hooks-test-"))
    projectDir = join(tmp, "proj")
    process.env["SUPATYPE_PROJECT_ROOT"] = projectDir
    process.env["SUPATYPE_PROJECT_REF"] = PROJECT
    process.env["COMPOSE_PROJECT_NAME"] = "supatype-self-host-control-test-none"
    docker = fakeDocker()
    ;({ server, baseUrl } = await startServer())
  })

  beforeEach(() => {
    docker.calls.length = 0
    docker.containers = ["worker-1"]
    docker.exited = false
    docker.restartStatus = 0
    rmSync(projectDir, { recursive: true, force: true })
    mkdirSync(join(projectDir, ".supatype"), { recursive: true })
    writeFileSync(join(projectDir, ".supatype", "manifest.json"), JSON.stringify({ functions_enabled: true }))
  })

  after(() => {
    server.close()
    rmSync(tmp, { recursive: true, force: true })
    delete process.env["SUPATYPE_PROJECT_ROOT"]
    delete process.env["SUPATYPE_PROJECT_REF"]
    delete process.env["COMPOSE_PROJECT_NAME"]
  })

  // Review r8 A5 (security): the route built each path with the name check alone, and never asked
  // where a link in the way led. The control plane mounts the Docker socket, so a write that a link
  // carries out of the project can end as root on the host.
  describe("a link in the hooks directory", () => {
    const outside = (): string => join(tmp, "outside-hooks")
    const deploy = () => request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP })

    beforeEach(() => {
      rmSync(outside(), { recursive: true, force: true })
      mkdirSync(outside(), { recursive: true })
      mkdirSync(join(projectDir, "hooks"), { recursive: true })
    })

    /** Makes the link, or skips the test where this machine cannot: never a silent pass. */
    function linkOrSkip(t: TestContext, target: string, path: string, kind: "junction" | "file"): boolean {
      try {
        symlinkSync(target, path, kind)
        return true
      } catch {
        t.skip(`this machine cannot make a ${kind} link`)
        return false
      }
    }

    // Per-hook deploys: the hook in the way is refused on its own, and reported; nothing is written
    // through the link.
    test("refuses a hook directory that is a link out of the project, that hook only", async (t) => {
      if (!linkOrSkip(t, outside(), join(projectDir, "hooks", "tag-note"), "junction")) return
      const res = await deploy()
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.deepEqual(refusedNames(res.json), ["tag-note"])
      assert.deepEqual(dataOf(res.json)["locked"], ["tag-note"])
      assert.deepEqual(readdirSync(outside()), [])
    })

    test("refuses a _supatype directory that is a link out of the project", async (t) => {
      if (!linkOrSkip(t, outside(), join(projectDir, "hooks", "_supatype"), "junction")) return
      const res = await deploy()
      assert.equal(res.status, 400, JSON.stringify(res.json))
      assert.deepEqual(readdirSync(outside()), [])
    })

    test("refuses a handler's index.ts that is a link leading nowhere, that hook only", async (t) => {
      mkdirSync(join(projectDir, "hooks", "tag-note"), { recursive: true })
      if (!linkOrSkip(t, join(outside(), "evil.ts"), join(projectDir, "hooks", "tag-note", "index.ts"), "file")) return
      const res = await deploy()
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.deepEqual(refusedNames(res.json), ["tag-note"])
      assert.deepEqual(readdirSync(outside()), [])
    })

    test("refuses a manifest that is a link to a file out of the project, and leaves that file alone", async (t) => {
      const elsewhere = join(outside(), "manifest.json")
      writeFileSync(elsewhere, JSON.stringify({ functions_enabled: true }))
      rmSync(join(projectDir, ".supatype", "manifest.json"))
      if (!linkOrSkip(t, elsewhere, join(projectDir, ".supatype", "manifest.json"), "file")) return
      const res = await deploy()
      assert.equal(res.status, 400, JSON.stringify(res.json))
      assert.equal(readFileSync(elsewhere, "utf8"), JSON.stringify({ functions_enabled: true }))
    })
  })

  test("writes each handler where the worker serves hooks, the adapter beside them, and the map", async () => {
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP })
    assert.equal(res.status, 200, JSON.stringify(res.json))
    assert.deepEqual(dataOf(res.json)["handlers"], ["tag-note"])
    const handler = readFileSync(join(projectDir, "hooks", "tag-note", "index.ts"), "utf8")
    // The project's own layout: the import the CLI flattened is put back.
    assert.match(handler, /from "\.\.\/_supatype\/hooks\.ts"/)
    assert.equal(readFileSync(join(projectDir, "hooks", "_supatype", "hooks.ts"), "utf8"), ADAPTER.source)
    const written = manifest(projectDir)
    assert.deepEqual(written["hooks"], MAP)
    assert.equal(written["functions_enabled"], true)
  })

  test("removes the map when the schema declares no hooks", async () => {
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP })
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [], map: {} })
    assert.equal(res.status, 200)
    assert.equal("hooks" in manifest(projectDir), false)
  })

  for (const name of ["../escape", "..", "a/../../escape", "..\\escape", "/abs", ".hidden", "", "_supatype"]) {
    test(`refuses the handler name ${JSON.stringify(name)} and writes nothing`, async () => {
      const before = tree(tmp)
      const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, {
        handlers: [TAG_NOTE, { name, source: "x" }],
        map: MAP,
      })
      assert.equal(res.status, 400)
      assert.equal(res.json["error"], "validation_error")
      assert.deepEqual(tree(tmp), before)
    })
  }

  // Review r8 C6: the CLI sends a hook of several files as `files`; it was refused everywhere.
  describe("a hook of several files", () => {
    const INDEX = 'import { hook } from "../_supatype/hooks.ts"\nimport { tag } from "./lib/tag.ts"\nexport default hook(async () => ({ tag }))\n'
    const LIB = 'export const tag = "t"\n'
    const hookDir = (): string => join(projectDir, "hooks", "tag-note")
    const deploy = (files: Record<string, string>) =>
      request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [{ ...TAG_NOTE, files }, ADAPTER], map: MAP })

    test("writes each file as sent under the hook's directory", async () => {
      const res = await deploy({ "index.ts": INDEX, "lib/tag.ts": LIB })
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.equal(readFileSync(join(hookDir(), "index.ts"), "utf8"), INDEX)
      assert.equal(readFileSync(join(hookDir(), "lib", "tag.ts"), "utf8"), LIB)
    })

    test("removes a source file a previous deploy wrote that is no longer sent, and keeps the rest", async () => {
      await deploy({ "index.ts": INDEX, "lib/tag.ts": LIB })
      writeFileSync(join(hookDir(), "README.md"), "notes\n")
      const res = await deploy({ "index.ts": INDEX.replace('import { tag } from "./lib/tag.ts"\n', "").replace("({ tag })", "({})") })
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.equal(existsSync(join(hookDir(), "lib", "tag.ts")), false)
      assert.equal(existsSync(join(hookDir(), "README.md")), true)
    })

    // Review r9 A-3: files with no index.ts wrote no entry, and the sweep then removed the old one.
    test("refuses files with no index.ts, that hook only, and keeps its previous version", async () => {
      await deploy({ "index.ts": INDEX, "lib/tag.ts": LIB })
      const before = tree(tmp)
      const res = await deploy({ "lib/tag.ts": LIB })
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.deepEqual(refusedNames(res.json), ["tag-note"])
      assert.deepEqual(dataOf(res.json)["kept"], ["tag-note"])
      assert.deepEqual(tree(tmp), before)
    })

    for (const path of ["../escape.ts", "/abs.ts", "C:\\abs.ts", "lib/../../escape.ts", ""]) {
      test(`refuses the file path ${JSON.stringify(path)}, that hook only, and writes none of it`, async () => {
        const res = await deploy({ "index.ts": INDEX, [path]: LIB })
        assert.equal(res.status, 200, JSON.stringify(res.json))
        assert.deepEqual(refusedNames(res.json), ["tag-note"])
        assert.deepEqual(dataOf(res.json)["locked"], ["tag-note"])
        assert.equal(existsSync(join(projectDir, "hooks", "tag-note")), false)
      })
    }
  })

  // Per-hook deploys (Nic, 2026-11-01): each hook passes or fails on its own. A hook the sender could
  // not deploy comes in `keep`: its code stays as it is, and the answer says kept or locked.
  describe("per-hook deploys", () => {
    const CHECK = { name: "check-title", source: TAG_NOTE.source }
    const MAP2 = { ...MAP, memo: { beforeChange: { function: "check-title" } } }
    const hookFile = (name: string): string => join(projectDir, "hooks", name, "index.ts")

    test("leaves a kept hook exactly as it is, never sweeps it, and deploys the others", async () => {
      const multi = { ...TAG_NOTE, files: { "index.ts": 'import { hook } from "../_supatype/hooks.ts"\nexport default hook(async () => ({}))\n', "lib/a.ts": "export {}\n" } }
      await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [multi, CHECK, ADAPTER], map: MAP2 })
      const before = statSync(hookFile("tag-note")).mtimeMs
      const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, {
        handlers: [{ ...CHECK, source: `${CHECK.source}// v2\n` }, ADAPTER],
        map: MAP2,
        keep: ["tag-note"],
      })
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.deepEqual(dataOf(res.json)["handlers"], ["check-title"])
      assert.deepEqual(dataOf(res.json)["kept"], ["tag-note"])
      assert.equal(statSync(hookFile("tag-note")).mtimeMs, before)
      assert.ok(existsSync(join(projectDir, "hooks", "tag-note", "lib", "a.ts")))
      assert.match(readFileSync(hookFile("check-title"), "utf8"), /\/\/ v2/)
    })

    test("locks a new hook it was told to keep, and takes a map that names it", async () => {
      const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [CHECK, ADAPTER], map: MAP2, keep: ["tag-note"] })
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.deepEqual(dataOf(res.json)["locked"], ["tag-note"])
      assert.deepEqual(manifest(projectDir)["hooks"], MAP2)
      assert.ok(existsSync(hookFile("check-title")))
    })

    test("writes the other hooks when the target refuses one", async () => {
      const bad = { ...TAG_NOTE, files: { "index.ts": "x", "../escape.ts": "x" } }
      const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [bad, CHECK, ADAPTER], map: MAP2 })
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.deepEqual(refusedNames(res.json), ["tag-note"])
      assert.deepEqual(dataOf(res.json)["handlers"], ["check-title"])
      assert.ok(existsSync(hookFile("check-title")))
    })

    // Review: a hook whose write failed part-way kept the files already written, and the answer still
    // said "kept: its previous version still runs". Its files are put back as they were.
    describe("when one of a hook's writes fails", () => {
      const FIRST = { "index.ts": 'import { a } from "./lib/a.ts"\nexport default () => ({ a })\n', "lib/a.ts": "export const a = 1\n" }
      const SECOND = { "index.ts": 'import { b } from "./lib/b.ts"\nexport default () => ({ b })\n', "lib/b.ts": "export const b = 2\n" }
      const deployFiles = (files: Record<string, string>) =>
        request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [{ ...TAG_NOTE, files }, ADAPTER], map: MAP })
      const dir = (): string => join(projectDir, "hooks", "tag-note")

      after(() => setFileWriterForTests(null))

      test("puts its files back as they were, so kept is true", async () => {
        assert.equal((await deployFiles(FIRST)).status, 200)
        setFileWriterForTests((file) => (file.path.endsWith("b.ts") ? Promise.reject(new Error("disk full")) : undefined))
        const res = await deployFiles(SECOND)
        setFileWriterForTests(null)
        assert.equal(res.status, 200, JSON.stringify(res.json))
        assert.deepEqual(refusedNames(res.json), ["tag-note"])
        assert.deepEqual(dataOf(res.json)["kept"], ["tag-note"])
        assert.equal(readFileSync(join(dir(), "index.ts"), "utf8"), FIRST["index.ts"])
        assert.equal(readFileSync(join(dir(), "lib", "a.ts"), "utf8"), FIRST["lib/a.ts"])
        assert.equal(existsSync(join(dir(), "lib", "b.ts")), false)
      })

      // Review: a file that could not be read was noted as absent, and a rollback would then have
      // deleted a file that was there; and the note was taken outside the hook's own try, so it
      // failed the whole request. It refuses that hook only, before anything of it is written.
      test("refuses a hook whose files cannot be read before writing, and still deploys the others", async () => {
        assert.equal((await deployFiles(FIRST)).status, 200)
        setFileReaderForTests((path) => (path.endsWith("a.ts") ? Promise.reject(Object.assign(new Error("permission denied"), { code: "EACCES" })) : undefined))
        const check = { name: "check-title", source: TAG_NOTE.source }
        const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, {
          handlers: [{ ...TAG_NOTE, files: SECOND }, check, ADAPTER],
          map: { ...MAP, memo: { beforeChange: { function: "check-title" } } },
        })
        setFileReaderForTests(null)
        assert.equal(res.status, 200, JSON.stringify(res.json))
        assert.deepEqual(refusedNames(res.json), ["tag-note"])
        assert.deepEqual(dataOf(res.json)["kept"], ["tag-note"])
        assert.equal(readFileSync(join(dir(), "index.ts"), "utf8"), FIRST["index.ts"])
        assert.equal(readFileSync(join(dir(), "lib", "a.ts"), "utf8"), FIRST["lib/a.ts"])
        assert.equal(existsSync(join(dir(), "lib", "b.ts")), false)
        assert.ok(existsSync(join(projectDir, "hooks", "check-title", "index.ts")))
      })

      test("says locked, not kept, when its files cannot be put back", async () => {
        assert.equal((await deployFiles(FIRST)).status, 200)
        // The new files fail, and so does putting the old index.ts back.
        setFileWriterForTests((file) =>
          file.path.endsWith("b.ts") || file.source === FIRST["index.ts"] ? Promise.reject(new Error("disk full")) : undefined,
        )
        const res = await deployFiles(SECOND)
        setFileWriterForTests(null)
        assert.equal(res.status, 200, JSON.stringify(res.json))
        assert.deepEqual(dataOf(res.json)["locked"], ["tag-note"])
        assert.equal(dataOf(res.json)["kept"], undefined)
        assert.match(JSON.stringify(dataOf(res.json)["refused"]), /could not be put back/)
      })
    })

    // Review: the worker reads the manifest on every missing hook route, and one read while it was
    // rewritten in place parsed as nothing. It is replaced whole (a new file, renamed over the old).
    test("replaces the manifest whole rather than rewriting it in place", async () => {
      const manifestFile = join(projectDir, ".supatype", "manifest.json")
      const before = statSync(manifestFile, { bigint: true }).ino
      const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [CHECK, ADAPTER], map: { memo: { beforeChange: { function: "check-title" } } } })
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.notEqual(statSync(manifestFile, { bigint: true }).ino, before)
      assert.deepEqual(readdirSync(join(projectDir, ".supatype")).filter((name) => name.includes(".tmp")), [])
    })

    test("still refuses a map naming a hook neither sent nor kept", async () => {
      const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [CHECK, ADAPTER], map: MAP2 })
      assert.equal(res.status, 400, JSON.stringify(res.json))
    })
  })

  // Review r8 A7: hook names were held to the lowercase function rule, which the CLI and Cloud do not
  // apply to hooks: a hook named onUserCreate deployed everywhere but here.
  test("accepts a hook name the CLI and Cloud accept, such as onUserCreate", async () => {
    const hook = { name: "onUserCreate", source: TAG_NOTE.source }
    const map = { note: { afterChange: { function: "onUserCreate" } } }
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [hook, ADAPTER], map })
    assert.equal(res.status, 200, JSON.stringify(res.json))
    assert.ok(existsSync(join(projectDir, "hooks", "onUserCreate", "index.ts")))
  })

  test("refuses a map naming a handler that was not uploaded, and writes nothing", async () => {
    const before = tree(tmp)
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [ADAPTER], map: MAP })
    assert.equal(res.status, 400)
    assert.match(String(res.json["message"]), /tag-note/)
    assert.deepEqual(tree(tmp), before)
  })

  test("refuses a caller without the gateway's secret", async () => {
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [], map: {} }, null)
    assert.equal(res.status, 401)
    assert.equal(existsSync(join(projectDir, "hooks")), false)
  })

  // A linked push wrote no validator or cache map on the stack, so neither applied there.
  const CHECK_TITLE = { name: "check-title", source: "export default () => ({ ok: true })\n" }
  const VALIDATORS = { note: { title: { function: "check-title", timeout: 5000, onUnavailable: "reject" } } }
  const CACHE = { note: { enabled: true, rows: true, maxTtl: 60 } }

  test("writes the validator and cache maps in the same manifest write", async () => {
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, {
      handlers: [TAG_NOTE, CHECK_TITLE, ADAPTER],
      map: MAP,
      validators: VALIDATORS,
      cache: CACHE,
    })
    assert.equal(res.status, 200, JSON.stringify(res.json))
    const written = manifest(projectDir)
    assert.deepEqual(written["validators"], VALIDATORS)
    assert.deepEqual(written["cache"], CACHE)
    assert.ok(existsSync(join(projectDir, "hooks", "check-title", "index.ts")))
  })

  test("removes a map sent empty, and leaves one not sent as it is", async () => {
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [CHECK_TITLE], map: {}, validators: VALIDATORS, cache: CACHE })
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [], map: {}, cache: {} })
    assert.equal(res.status, 200)
    const written = manifest(projectDir)
    assert.equal("cache" in written, false)
    assert.deepEqual(written["validators"], VALIDATORS)
  })

  test("refuses a validator map naming a function that was not uploaded, and writes nothing", async () => {
    const before = tree(tmp)
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [], map: {}, validators: VALIDATORS })
    assert.equal(res.status, 400)
    assert.match(String(res.json["message"]), /check-title/)
    assert.deepEqual(tree(tmp), before)
  })

  // The after-hook listener reads each hooked table's columns and key from a map beside `hooks`.
  const TABLES = { note: { columns: { afterChange: "all", afterDelete: "safe" }, restrictedColumns: ["secret"], primaryKey: ["id"] } }

  test("writes the table map beside the hook map", async () => {
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, tables: TABLES })
    assert.equal(res.status, 200, JSON.stringify(res.json))
    const written = manifest(projectDir)
    assert.deepEqual(written["tables"], TABLES)
    assert.deepEqual(written["hooks"], MAP)
  })

  test("refuses a table map whose entries are not the manifest's", async () => {
    const before = tree(tmp)
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, {
      handlers: [],
      map: {},
      tables: { note: { columns: { afterChange: "every" }, restrictedColumns: [], primaryKey: [] } },
    })
    assert.equal(res.status, 400)
    assert.deepEqual(tree(tmp), before)
  })

  // A summary of every model, for the project MCP service: a map of its own, kept like the others.
  const MODELS = { Note: { label: "Note", versions: true, fields: [{ name: "id", type: "uuid", required: true }, { name: "title", type: "text" }] } }

  test("writes the model map beside the table map", async () => {
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, models: MODELS })
    assert.equal(res.status, 200, JSON.stringify(res.json))
    assert.deepEqual(manifest(projectDir)["models"], MODELS)
  })

  test("leaves the model map as it is when a deploy does not send one", async () => {
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, models: MODELS })
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP })
    assert.equal(res.status, 200, JSON.stringify(res.json))
    assert.deepEqual(manifest(projectDir)["models"], MODELS)
  })

  test("refuses a model map whose entries are not the manifest's", async () => {
    const before = tree(tmp)
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, {
      handlers: [],
      map: {},
      models: { Note: { fields: [{ name: "id" }] } },
    })
    assert.equal(res.status, 400)
    assert.deepEqual(tree(tmp), before)
  })

  // The app MCP's exposure, for the server that serves it to the app's end users.
  const MCP_APP = {
    enabled: true,
    name: "Notes",
    dynamic_registration: true,
    disabled_operations: {},
    models: [
      {
        model: "Note", schema: "public", table: "note", description: "A note", tool_prefix: "note", operations: ["read"], key: ["id"],
        fields: [{ name: "id", type: "uuid", readable: true, writable: false, required: false, enum: null, description: null }],
        confirm_delete: true, versions: false,
      },
    ],
  }

  test("writes the app MCP's entry, and an empty one removes it", async () => {
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, mcp_app: MCP_APP })
    assert.equal(res.status, 200, JSON.stringify(res.json))
    assert.deepEqual(manifest(projectDir)["mcp_app"], MCP_APP)
    const off = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, mcp_app: {} })
    assert.equal(off.status, 200, JSON.stringify(off.json))
    assert.equal("mcp_app" in manifest(projectDir), false)
  })

  test("refuses an app MCP entry that is not the contract's", async () => {
    const before = tree(tmp)
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [], map: {}, mcp_app: { enabled: true } })
    assert.equal(res.status, 400)
    assert.deepEqual(tree(tmp), before)
  })

  const INTEGRATIONS = { acme: { name: "acme", events: { signature: { style: "hmac-base64", header: "x-sig", secret: { env: ["ACME_SECRET"] } } } } }
  const SOURCES = { item: { model: "Item", integration: "acme", id: "id", columns: { id: "external_id" }, save: ["items/update"], remove: [], map: { title: "title" } } }
  const ERASURE = { item: { tenant: "tenant_id", personal: ["title"] } }

  test("writes the integration, source and erasure maps, and an empty map removes each", async () => {
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, integrations: INTEGRATIONS, sources: SOURCES, erasure: ERASURE })
    assert.equal(res.status, 200, JSON.stringify(res.json))
    assert.deepEqual(manifest(projectDir)["integrations"], INTEGRATIONS)
    assert.deepEqual(manifest(projectDir)["sources"], SOURCES)
    assert.deepEqual(manifest(projectDir)["erasure"], ERASURE)
    const off = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, integrations: {}, sources: {}, erasure: {} })
    assert.equal(off.status, 200, JSON.stringify(off.json))
    for (const key of ["integrations", "sources", "erasure"]) assert.equal(key in manifest(projectDir), false, key)
  })

  test("leaves a map the body does not send as the manifest has it", async () => {
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, integrations: INTEGRATIONS })
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP })
    assert.equal(res.status, 200, JSON.stringify(res.json))
    assert.deepEqual(manifest(projectDir)["integrations"], INTEGRATIONS)
  })

  test("refuses each integration map that is not the contract's, naming the key, and writes nothing", async () => {
    const before = tree(tmp)
    for (const [key, value] of [["integrations", { acme: { name: 1 } }], ["sources", { item: { model: "Item" } }], ["erasure", { item: { tenant: "tenant_id" } }]] as const) {
      const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, [key]: value })
      assert.equal(res.status, 400, `${key}: ${JSON.stringify(res.json)}`)
      assert.match(JSON.stringify(res.json), new RegExp(key))
    }
    assert.deepEqual(tree(tmp), before)
  })

  const SCHEDULES = { tidy: { function: "report", timeout: 10000, cron: "0 3 * * *" }, poll: { function: "report", timeout: 5000, every: 900 } }

  /** The edge function the jobs call, served from the project's functions folder as `functions deploy` leaves it. */
  function serveReport(): void {
    mkdirSync(join(projectDir, "functions", "report"), { recursive: true })
    writeFileSync(join(projectDir, "functions", "report", "index.ts"), "export default () => new Response(null, { status: 204 })\n")
  }

  test("writes the timed jobs, and an empty map removes them", async () => {
    serveReport()
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, schedules: SCHEDULES })
    assert.equal(res.status, 200, JSON.stringify(res.json))
    assert.deepEqual(manifest(projectDir)["schedules"], SCHEDULES)
    const off = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, schedules: {} })
    assert.equal(off.status, 200, JSON.stringify(off.json))
    assert.equal("schedules" in manifest(projectDir), false)
  })

  test("writes each function's own CORS, and an empty map removes it", async () => {
    const cors = { report: "self", widget: { origins: ["https://a.example"] } }
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, function_cors: cors })
    assert.equal(res.status, 200, JSON.stringify(res.json))
    assert.deepEqual(manifest(projectDir)["function_cors"], cors)
    const off = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, function_cors: {} })
    assert.equal(off.status, 200, JSON.stringify(off.json))
    assert.equal("function_cors" in manifest(projectDir), false)
  })

  test("refuses a job with both every and cron, and writes nothing", async () => {
    serveReport()
    const before = tree(tmp)
    const both = { tidy: { function: "report", timeout: 10000, every: 900, cron: "0 3 * * *" } }
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, schedules: both })
    assert.equal(res.status, 400, JSON.stringify(res.json))
    assert.match(JSON.stringify(res.json), /exactly one of every/)
    assert.deepEqual(tree(tmp), before)
  })

  test("refuses a job that calls a function the stack does not serve, and writes nothing", async () => {
    const before = tree(tmp)
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, schedules: { tidy: { function: "ghost", timeout: 10000, every: 900 } } })
    assert.equal(res.status, 400)
    assert.match(JSON.stringify(res.json), /ghost/)
    assert.match(JSON.stringify(res.json), /supatype functions deploy ghost/)
    assert.deepEqual(tree(tmp), before)
  })

  test("does not take a hook handler for the edge function a job calls", async () => {
    // tag-note is a hook here (already on disk and sent again); a job calls the public function of that name, which is not there.
    mkdirSync(join(projectDir, "hooks", "tag-note"), { recursive: true })
    writeFileSync(join(projectDir, "hooks", "tag-note", "index.ts"), "export default () => {}\n")
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP, schedules: { tidy: { function: "tag-note", timeout: 10000, every: 900 } } })
    assert.equal(res.status, 400)
    assert.match(JSON.stringify(res.json), /tag-note/)
  })

  test("refuses a cache map whose settings are not the manifest's", async () => {
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [], map: {}, cache: { note: { maxTtl: "60" } } })
    assert.equal(res.status, 400)
  })

  // Every push restarted the worker and rewrote every file, though nothing had changed.
  // Review: staleness by content, not file times, which clock skew and rsync-kept mtimes defeated.
  test("restarts nothing for a deploy of what the worker already loaded, and writes nothing", async () => {
    const body = { handlers: [TAG_NOTE, ADAPTER], map: MAP, validators: {}, cache: {} }
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, body)
    const handler = join(projectDir, "hooks", "tag-note", "index.ts")
    const manifestFile = join(projectDir, ".supatype", "manifest.json")
    const before = [statSync(handler).mtimeMs, statSync(manifestFile).mtimeMs]
    docker.calls.length = 0
    const again = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, body)
    assert.equal(again.status, 200)
    assert.equal(dataOf(again.json)["restarted"], false)
    assert.deepEqual([statSync(handler).mtimeMs, statSync(manifestFile).mtimeMs], before)
    // One `docker ps` checks the worker runs, and nothing more is asked of Docker.
    assert.deepEqual(docker.calls.map((args) => args[0]), ["ps"])
  })

  // Review: the hash took every file, so a README or an editor's temp file restarted the worker.
  test("restarts nothing for files the worker does not load, and restarts for a module it imports", async () => {
    const body = { handlers: [TAG_NOTE, ADAPTER], map: MAP, validators: {}, cache: {} }
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, body)
    const hookDir = join(projectDir, "hooks", "tag-note")
    writeFileSync(join(hookDir, "README.md"), "notes\n")
    writeFileSync(join(hookDir, "index.ts~"), "backup\n")
    writeFileSync(join(hookDir, ".index.ts.swp"), "swap\n")
    mkdirSync(join(projectDir, "hooks", ".git"), { recursive: true })
    writeFileSync(join(projectDir, "hooks", ".git", "HEAD.ts"), "ref\n")
    const untouched = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, body)
    assert.equal(dataOf(untouched.json)["restarted"], false)
    mkdirSync(join(projectDir, "hooks", "_shared"), { recursive: true })
    writeFileSync(join(projectDir, "hooks", "_shared", "util.ts"), "export const x = 1\n")
    const imported = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, body)
    assert.equal(dataOf(imported.json)["restarted"], true)
  })

  // Review r7: the CLI sends exactly the files `workerLoadsFile` counts, and the hash must count the
  // same ones, or a deploy restarts for a file it never sent, or misses one it did.
  test("restarts for exactly the files workerLoadsFile counts, the rule a deploy sends by", async () => {
    const body = { handlers: [TAG_NOTE, ADAPTER], map: MAP, validators: {}, cache: {} }
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, body)
    const paths = ["tag-note/data.json", "tag-note/lib/util.mjs", "tag-note/notes.txt", "tag-note/.cache/x.ts", "tag-note/types.d.ts"]
    for (const [i, path] of paths.entries()) {
      const file = join(projectDir, "hooks", ...path.split("/"))
      mkdirSync(join(file, ".."), { recursive: true })
      writeFileSync(file, `// ${i}\n`)
      const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, body)
      assert.equal(dataOf(res.json)["restarted"], workerLoadsFile(path), path)
    }
  })

  test("restarts for a hook edited on disk before the push, though the push writes nothing", async () => {
    // A stack run from the project's own checkout has the edit before the push sends it.
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP })
    const edited = { name: "tag-note", source: `${TAG_NOTE.source}// edited\n` }
    writeFileSync(join(projectDir, "hooks", "tag-note", "index.ts"), edited.source.split("./_supatype-hooks.ts").join("../_supatype/hooks.ts"))
    const again = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [edited, ADAPTER], map: MAP })
    assert.equal(dataOf(again.json)["restarted"], true)
  })

  test("restarts for a map someone else changed in the manifest", async () => {
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP })
    const edited = manifest(projectDir)
    writeFileSync(join(projectDir, ".supatype", "manifest.json"), JSON.stringify({ ...edited, validators: { note: { title: { function: "tag-note" } } } }))
    const again = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP })
    assert.equal(dataOf(again.json)["restarted"], true)
  })

  // Restarting for every push that carries handlers took every function down on each push.
  test("restarts nothing for a deploy with no handlers whose maps are already there", async () => {
    const body = { handlers: [], map: {}, validators: {}, cache: {} }
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, body)
    const again = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, body)
    assert.equal(dataOf(again.json)["restarted"], false)
  })

  // The server reads the cache map; the worker does not, so a restart buys nothing.
  test("writes a cache-only change without restarting the worker", async () => {
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [], map: {} })
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [], map: {}, cache: { note: { enabled: true } } })
    assert.equal(dataOf(res.json)["restarted"], false)
    assert.deepEqual(manifest(projectDir)["cache"], { note: { enabled: true } })
  })

  // Nic's decision (a): every deploy checks the worker runs, and starts it if not.
  test("starts a worker that has stopped, though what it loads has not changed", async () => {
    const body = { handlers: [TAG_NOTE, ADAPTER], map: MAP }
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, body)
    docker.exited = true
    docker.calls.length = 0
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, body)
    assert.equal(res.status, 200, JSON.stringify(res.json))
    assert.deepEqual(docker.calls.filter((args) => args[0] !== "ps"), [["start", "worker-1"]])
    assert.equal(docker.calls.filter((args) => args[0] === "ps").length, 1)
  })

  test("answers 200 with a warning when Docker cannot be reached and nothing needed restarting", async () => {
    const body = { handlers: [TAG_NOTE, ADAPTER], map: MAP }
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, body)
    docker.psStatus = 1
    docker.psSays = "Cannot connect to the Docker daemon"
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, body)
    docker.psStatus = 0
    assert.equal(res.status, 200, JSON.stringify(res.json))
    assert.equal(dataOf(res.json)["restarted"], false)
    assert.match(String(dataOf(res.json)["warning"]), /Cannot connect to the Docker daemon/)
  })

  test("answers 502 when Docker cannot be reached and the worker needed restarting", async () => {
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP })
    docker.psStatus = 1
    docker.psSays = "Cannot connect to the Docker daemon"
    const edited = { name: "tag-note", source: `${TAG_NOTE.source}// unreachable\n` }
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [edited, ADAPTER], map: MAP })
    docker.psStatus = 0
    assert.equal(res.status, 502)
    assert.match(String(res.json["message"]), /Cannot connect to the Docker daemon/)
  })

  test("starts a worker that has stopped when a deploy changes what it loads", async () => {
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP })
    docker.exited = true
    docker.calls.length = 0
    const edited = { name: "tag-note", source: `${TAG_NOTE.source}// stopped\n` }
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [edited, ADAPTER], map: MAP })
    assert.equal(res.status, 200, JSON.stringify(res.json))
    // Round 6 N29: the restart gives the worker the stop grace compose gives it, above its drain.
    assert.deepEqual(docker.calls.find((args) => args[0] === "restart"), ["restart", "-t", "10", "worker-1"])
  })

  test("keeps a restart owed across a control plane restart, in the project's .supatype", async () => {
    docker.restartStatus = 1
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP })
    assert.ok(existsSync(join(projectDir, ".supatype", "functions-worker-restart-owed")))
    docker.restartStatus = 0
    // Only the file says so: a control plane started since knows nothing else. A deploy that changes
    // nothing still makes the restart, then clears it.
    rmSync(join(projectDir, "hooks"), { recursive: true, force: true })
    writeFileSync(join(projectDir, ".supatype", "manifest.json"), JSON.stringify({ functions_enabled: true }))
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [], map: {} })
    assert.equal(dataOf(res.json)["restarted"], true)
    assert.equal(existsSync(join(projectDir, ".supatype", "functions-worker-restart-owed")), false)
  })

  test("answers a manifest that is not JSON with 409, as one that is not an object", async () => {
    writeFileSync(join(projectDir, ".supatype", "manifest.json"), "{ not json")
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [], map: {} })
    assert.equal(res.status, 409)
  })

  // Local test round 5: the control-plane image has Docker without the compose plugin, so `docker
  // compose -p ... restart` failed, unreported: the push said its hooks were deployed and the worker
  // kept serving its old routes.
  test("restarts the worker container its compose labels name, without compose", async () => {
    await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP })
    assert.ok(docker.calls.every((args) => !args.includes("compose")), JSON.stringify(docker.calls))
    const ps = docker.calls.find((args) => args[0] === "ps") ?? []
    assert.ok(ps.includes("label=com.docker.compose.project=supatype-self-host-control-test-none"))
    assert.ok(ps.includes("label=com.docker.compose.service=functions-worker"))
    assert.deepEqual(docker.calls.find((args) => args[0] === "restart"), ["restart", "-t", "10", "worker-1"])
  })

  test("answers 502 with the reason when the worker cannot be restarted, and restarts it next time", async () => {
    docker.restartStatus = 1
    docker.restartSays = "Error response from daemon: no such container"
    const failed = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP })
    assert.equal(failed.status, 502)
    assert.match(String(failed.json["message"]), /no such container/)
    // The files are written by then; the next deploy, though nothing changed, restarts the worker.
    docker.restartStatus = 0
    docker.calls.length = 0
    const again = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP })
    assert.equal(again.status, 200)
    assert.equal(dataOf(again.json)["restarted"], true)
  })

  test("answers 502 saying no worker container exists at all", async () => {
    docker.containers = []
    const res = await request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [TAG_NOTE, ADAPTER], map: MAP })
    assert.equal(res.status, 502)
    assert.match(String(res.json["message"]), /no functions-worker container exists/)
  })

  describe("content rebuild keys", () => {
    const deploy = (extra: Record<string, unknown>) =>
      request(baseUrl, "POST", `/projects/${PROJECT}/hooks/deploy`, { handlers: [], map: {}, ...extra })
    const SITE_REBUILD = { posts: { model: "Post", sites: "all", visibleAt: "published_at" }, authors: { model: "Author", sites: "all" } }
    const GITHUB = { kind: "github", repo: "acme/site", event: "supatype-content", token: { env: "SITE_GITHUB_TOKEN" } }

    test("writes site_rebuild and site_rebuild_target into the manifest as sent", async () => {
      const res = await deploy({ site_rebuild: SITE_REBUILD, site_rebuild_target: GITHUB })
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.deepEqual(manifest(projectDir)["site_rebuild"], SITE_REBUILD)
      assert.deepEqual(manifest(projectDir)["site_rebuild_target"], GITHUB)
    })

    test("accepts a webhook target and a list of site names", async () => {
      const target = { kind: "webhook", url: "https://ci.example.com/hook", secret: { env: "SITE_HOOK_SECRET" } }
      const res = await deploy({ site_rebuild: { posts: { model: "Post", sites: ["blog"] } }, site_rebuild_target: target })
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.deepEqual(manifest(projectDir)["site_rebuild_target"], target)
    })

    test("accepts a supatype target with only its kind", async () => {
      const target = { kind: "supatype" }
      const res = await deploy({ site_rebuild: SITE_REBUILD, site_rebuild_target: target })
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.deepEqual(manifest(projectDir)["site_rebuild_target"], target)
      const bad = await deploy({ site_rebuild_target: { kind: "supatype", repo: "acme/site" } })
      assert.equal(bad.status, 400)
    })

    test("accepts a webhook URL held in the environment, as { env } and by name only", async () => {
      const target = { kind: "webhook", url: { env: "SITE_BUILD_HOOK" }, secret: { env: "SITE_HOOK_SECRET" } }
      const res = await deploy({ site_rebuild: SITE_REBUILD, site_rebuild_target: target })
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.deepEqual(manifest(projectDir)["site_rebuild_target"], target)
    })

    test("leaves both keys alone when not sent, and removes them when empty", async () => {
      await deploy({ site_rebuild: SITE_REBUILD, site_rebuild_target: GITHUB })
      await deploy({})
      assert.deepEqual(manifest(projectDir)["site_rebuild"], SITE_REBUILD)
      assert.deepEqual(manifest(projectDir)["site_rebuild_target"], GITHUB)
      const res = await deploy({ site_rebuild: {}, site_rebuild_target: {} })
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.equal("site_rebuild" in manifest(projectDir), false)
      assert.equal("site_rebuild_target" in manifest(projectDir), false)
    })

    test("removes the target when the CLI sends it as an empty map", async () => {
      await deploy({ site_rebuild: SITE_REBUILD, site_rebuild_target: GITHUB })
      const res = await deploy({ site_rebuild: SITE_REBUILD, site_rebuild_target: {} })
      assert.equal(res.status, 200, JSON.stringify(res.json))
      assert.equal("site_rebuild_target" in manifest(projectDir), false)
    })

    test("refuses a null target, a target that carries a secret value, a bad repo or a bad map, and writes nothing", async () => {
      const bad: Array<Record<string, unknown>> = [
        { site_rebuild_target: { ...GITHUB, token: "ghp_realtoken" } },
        { site_rebuild_target: { ...GITHUB, repo: "not a repo" } },
        { site_rebuild_target: { kind: "ftp" } },
        { site_rebuild_target: null },
        { site_rebuild_target: { kind: "webhook", url: { env: "lower_case" }, secret: { env: "SITE_HOOK_SECRET" } } },
        { site_rebuild_target: { kind: "webhook", url: { env: "" }, secret: { env: "SITE_HOOK_SECRET" } } },
        { site_rebuild_target: { kind: "webhook", url: 5, secret: { env: "SITE_HOOK_SECRET" } } },
        { site_rebuild: { posts: { model: "Post", sites: 3 } } },
      ]
      for (const body of bad) {
        const res = await deploy(body)
        assert.equal(res.status, 400, JSON.stringify(body))
        assert.equal("site_rebuild" in manifest(projectDir), false)
        assert.equal("site_rebuild_target" in manifest(projectDir), false)
      }
    })
  })

  test("answers another project ref as unknown", async () => {
    const res = await request(baseUrl, "POST", "/projects/other/hooks/deploy", { handlers: [], map: {} })
    assert.equal(res.status, 404)
  })
})
