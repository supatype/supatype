// End to end test of the app MCP, phase 3, against a real self-host Compose stack, with real MCP
// agents: the official MCP SDK client signs in with OAuth (discovery, dynamic registration, PKCE,
// the consent API), then lists and calls tools. Covers phase 2 (OAuth sign in, hints, cursor paging,
// the runtime switch, limits, MCP API keys) and phase 3 (function tools, SQL tools, bulk upsert,
// confirmation by input request, the output cap), then a real Claude Code run.
//
//   node tests/e2e/app-mcp-agent.mjs <project dir>
//
// The last step runs a real Claude Code (`claude -p`, signed in, one model call). It runs only with
// E2E_APP_MCP_CLAUDE=1; CI leaves that unset. E2E_DB_CONTAINER names the stack's db container when it
// is not supatype-<project>-db-1. The script exits non-zero when any check fails.
//
// The project dir is a Supatype project whose stack is up (self-host Compose) and whose schema is
// pushed: take a fresh `supatype init`, copy tests/e2e/app-mcp-agent/ over it (schema, hooks,
// functions, sql, supatype.config.ts), create the function in sql/sneaky.sql, push. It needs
// SUPATYPE_KONG_PORT in the project's .env, the SDK from the repository's node_modules, and Docker
// for the checks that read the database directly (the stack's db container).
import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const args = process.argv.slice(2)
const projDir = resolve(args.find((a) => !a.startsWith("--")) ?? ".")
const withClaude = process.env.E2E_APP_MCP_CLAUDE === "1"
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")

function sdkDir() {
  const pnpm = join(repoRoot, "node_modules", ".pnpm")
  const dir = readdirSync(pnpm).find((d) => d.startsWith("@modelcontextprotocol+sdk@"))
  if (dir === undefined) throw new Error("the MCP SDK is not installed: run pnpm install")
  return join(pnpm, dir, "node_modules", "@modelcontextprotocol", "sdk")
}
const sdk = (p) => import(pathToFileURL(join(sdkDir(), "dist", "esm", p)).href)
const { Client } = await sdk("client/index.js")
const { StreamableHTTPClientTransport } = await sdk("client/streamableHttp.js")
const { UnauthorizedError } = await sdk("client/auth.js")

const env = Object.fromEntries(
  readFileSync(join(projDir, ".env"), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Z_0-9]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
)
const BASE = `http://localhost:${env.SUPATYPE_KONG_PORT}`
const MCP = new URL(`${BASE}/mcp/v1`)
const REDIRECT = "http://127.0.0.1:33418/callback"
const PROJECT = (readFileSync(join(projDir, "supatype.config.ts"), "utf8").match(/name:\s*"([^"]+)"/) ?? [])[1] ?? "amcp3"
const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? `supatype-${PROJECT}-db-1`
const RUN = Date.now().toString(36)

const results = []
const check = (name, ok, detail = "") => {
  results.push({ name, ok })
  const d = typeof detail === "string" ? detail : JSON.stringify(detail)
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${d ? `: ${String(d).slice(0, 360)}` : ""}`)
}

// ---------------------------------------------------------------- helpers
async function http(path, { method = "GET", body, token, apikey = env.ANON_KEY, headers = {} } = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { apikey, "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const text = await r.text()
  let json
  try { json = JSON.parse(text) } catch { json = text }
  return { status: r.status, json, headers: r.headers }
}

/** Rows from the database as the superuser, one array of strings per row. */
function sql(query) {
  const out = spawnSync(
    "docker",
    ["exec", "-e", `PGPASSWORD=${env.POSTGRES_PASSWORD}`, DB_CONTAINER, "psql", "-U", env.POSTGRES_USER ?? "supatype_admin", "-d", env.POSTGRES_DB ?? PROJECT, "-At", "-F", "|", "-c", query],
    { encoding: "utf8" },
  )
  if (out.status !== 0) throw new Error(`psql failed: ${out.stderr}`)
  return out.stdout.split(/\r?\n/).filter((l) => l !== "").map((l) => l.split("|"))
}
const count = (where = "true") => Number(sql(`select count(*) from public.task where ${where}`)[0][0])

async function userSession(email, appMetadata) {
  const password = "Agent-Pass-2026!x"
  const created = await http("/auth/v1/admin/users", {
    method: "POST", token: env.SERVICE_ROLE_KEY, apikey: env.SERVICE_ROLE_KEY,
    body: { email, password, email_confirm: true, ...(appMetadata ? { app_metadata: appMetadata } : {}) },
  })
  if (created.status >= 300) throw new Error(`create user ${created.status} ${JSON.stringify(created.json)}`)
  const login = await http("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } })
  if (login.status !== 200) throw new Error(`login ${login.status} ${JSON.stringify(login.json)}`)
  return login.json.access_token
}

class Provider {
  constructor(userToken, name = "agent") {
    this.userToken = userToken
    this.name = name
    this.info = undefined
    this.tok = undefined
    this.verifier = ""
    this.code = undefined
    this.consentSeen = undefined
  }
  get redirectUrl() { return REDIRECT }
  get clientMetadata() {
    return { client_name: this.name, redirect_uris: [REDIRECT], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }
  }
  clientInformation() { return this.info }
  saveClientInformation(i) { this.info = i }
  tokens() { return this.tok }
  saveTokens(t) { this.tok = t }
  saveCodeVerifier(v) { this.verifier = v }
  codeVerifier() { return this.verifier }
  async redirectToAuthorization(url) {
    // The browser step: follow the authorize URL to the consent page, then the person approves.
    let next = url.toString()
    for (let i = 0; i < 6; i++) {
      const r = await fetch(next, { redirect: "manual" })
      const loc = r.headers.get("location")
      if (!loc) throw new Error(`authorize stopped at ${r.status} ${next} ${await r.text()}`)
      next = new URL(loc, next).toString()
      const id = new URL(next).searchParams.get("authorization_id")
      if (id) {
        this.consentSeen = (await http(`/auth/v1/oauth/authorizations/${encodeURIComponent(id)}`, { token: this.userToken })).json
        const answer = await http(`/auth/v1/oauth/authorizations/${encodeURIComponent(id)}/consent`, {
          method: "POST", token: this.userToken, body: { action: "approve" },
        })
        if (answer.status !== 200) throw new Error(`approve ${answer.status} ${JSON.stringify(answer.json)}`)
        this.code = new URL(answer.json.redirect_url).searchParams.get("code")
        return
      }
    }
    throw new Error(`no consent page reached, last ${next}`)
  }
}

async function connect(provider) {
  const client = new Client({ name: provider.name, version: "1.0.0" })
  const first = new StreamableHTTPClientTransport(MCP, { authProvider: provider })
  try {
    await client.connect(first)
  } catch (e) {
    if (!(e instanceof UnauthorizedError)) throw e
    await first.finishAuth(provider.code)
    await client.connect(new StreamableHTTPClientTransport(MCP, { authProvider: provider }))
  }
  return client
}

const call = async (client, name, a) => {
  try { return await client.callTool({ name, arguments: a }) } catch (e) { return { isError: true, thrown: String(e?.message ?? e) } }
}
const said = (r) => JSON.stringify(r.content ?? r.thrown ?? "").slice(0, 300)
const textOf = (r) => (r.content ?? []).map((c) => c.text ?? "").join("")
/** What a tool answered, as data: structuredContent, else the text parsed as JSON. */
const dataOf = (r) => {
  if (r.structuredContent !== undefined) return r.structuredContent
  try { return JSON.parse(textOf(r)) } catch { return undefined }
}
const rowsOf = (r) => {
  const d = dataOf(r)
  if (Array.isArray(d)) return d
  return d?.rows ?? d?.records ?? d?.items ?? d?.results ?? d?.data ?? []
}
const nextOf = (sc) => sc?.next_cursor ?? sc?.nextCursor ?? sc?.cursor

/** A raw MCP call on protocol 2026-07-28, which the SDK client does not speak yet: no initialize,
 * the version, client and capabilities travel in _meta, and a question comes back as a result. */
async function rawCall(token, name, a, { elicitation = true, extra = {} } = {}) {
  const meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "raw-2026", version: "1.0.0" },
    "io.modelcontextprotocol/clientCapabilities": elicitation ? { elicitation: { form: {} } } : {},
  }
  const r = await fetch(MCP, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": name,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: a, _meta: meta, ...extra } }),
  })
  const text = await r.text()
  const data = text.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).pop() ?? text
  let body
  try { body = JSON.parse(data) } catch { body = { raw: text } }
  return { status: r.status, body, result: body.result, error: body.error }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function adminConfig(disabled) {
  const r = await http("/admin/v1/config/mcp", { method: "PATCH", token: env.SERVICE_ROLE_KEY, apikey: env.SERVICE_ROLE_KEY, body: { disabled_operations: disabled } })
  return r
}
const toolNames = async (client) => (await client.listTools()).tools.map((t) => t.name).sort()

// A run that died after switching something off must not leave it off.
await adminConfig({})
await sleep(6500)

// ---------------------------------------------------------------- 1. OAuth sign in (phase 2)
const aliceEmail = `alice-${RUN}@example.com`
const alice = await userSession(aliceEmail)
const prov = new Provider(alice, "p3-agent")
const client = await connect(prov)
check("agent signed in through OAuth (DCR + PKCE + consent)", prov.tok?.access_token !== undefined)
check("consent named the self-registered client", JSON.stringify(prov.consentSeen ?? {}).includes("p3-agent"), prov.consentSeen)
check("server title comes from mcp.app.name", client.getServerVersion()?.title === "Acme Tasks", client.getServerVersion())
check("instructions reach the agent", (client.getInstructions() ?? "").includes("Acme"), client.getInstructions() ?? "")

const { tools } = await client.listTools()
const names = tools.map((t) => t.name).sort()
const EXPECTED = [
  "add_task", "admin_count", "interface_create", "interface_field_create", "interface_field_delete", "interface_field_get", "interface_field_list", "interface_field_update", "interface_get", "interface_list", "interface_update", "note_create", "note_get", "note_list", "note_update", "sneaky_write", "task_bulk", "task_create", "task_delete", "task_dump", "task_get",
  "task_list", "task_scores", "task_update", "tasks_by_status", "whoami",
]
check("tools are the model's, the bulk tool, the custom tools and whoami", JSON.stringify(names) === JSON.stringify(EXPECTED), names)
const byName = Object.fromEntries(tools.map((t) => [t.name, t]))
check("task_list declares an outputSchema", byName.task_list?.outputSchema?.type === "object")
check("task_list takes a cursor", byName.task_list?.inputSchema?.properties?.cursor !== undefined)
check("status hint reaches the create tool", JSON.stringify(byName.task_create?.inputSchema ?? {}).includes("Use done when"))
check("custom tool input comes from the schema", JSON.stringify(byName.add_task?.inputSchema ?? {}).includes("The task's id in the other system"), byName.add_task?.inputSchema)
check("a read-only custom tool is annotated read-only", byName.tasks_by_status?.annotations?.readOnlyHint === true, byName.tasks_by_status?.annotations)
check("the bulk tool takes 1 to 50 records", byName.task_bulk?.inputSchema?.properties?.records?.maxItems === 50, byName.task_bulk?.inputSchema?.properties?.records)

const who = await call(client, "whoami", {})
check("whoami answers", !who.isError, who.structuredContent ?? who.content)

// ---------------------------------------------------------------- 2. data tools, cursor, hints (phase 2)
for (let i = 0; i < 7; i++) {
  const r = await call(client, "task_create", { external_id: `ext-${RUN}-${i}`, title: `task ${i}`, status: i % 2 ? "done" : "open" })
  if (i === 0) check("task_create works and returns structuredContent", !r.isError && r.structuredContent !== undefined, r.structuredContent ?? said(r))
}
const page1 = await call(client, "task_list", { limit: 3, order: "title.asc" })
const sc1 = page1.structuredContent
check("first page has 3 rows and a next cursor", rowsOf(page1).length === 3 && typeof nextOf(sc1) === "string", JSON.stringify(sc1 ?? said(page1)))
const page2 = await call(client, "task_list", { limit: 3, order: "title.asc", cursor: nextOf(sc1) })
const t1 = rowsOf(page1).map((r) => r.title)
const t2 = rowsOf(page2).map((r) => r.title)
check("cursor page 2 continues without overlap", t2.length === 3 && t2.every((t) => !t1.includes(t)), `${t1} | ${t2}`)
check("internal_score is never shown", !JSON.stringify(page1).includes("internal_score"))
const tampered = await call(client, "task_list", { limit: 3, order: "title.desc", cursor: nextOf(sc1) })
check("a cursor reused with another order is refused", tampered.isError === true, said(tampered))
check("the model's before hook ran on the created rows (internal_score 100)", count(`external_id like 'ext-${RUN}-%' and internal_score = 100`) === 7, sql(`select external_id, internal_score from public.task where external_id like 'ext-${RUN}-%' limit 3`))

// ---------------------------------------------------------------- 3. function tool: hook and validator ran
const fnOk = await call(client, "add_task", { external_id: `fn-${RUN}`, title: "written by the function tool" })
check("add_task (function tool) wrote a task", !fnOk.isError, fnOk.structuredContent ?? said(fnOk))
check("the before hook ran on the function tool's write (internal_score 100)", count(`external_id = 'fn-${RUN}' and internal_score = 100`) === 1, sql(`select external_id, internal_score, title from public.task where external_id = 'fn-${RUN}'`))
const before = count()
const fnBad = await call(client, "add_task", { external_id: `fn-bad-${RUN}`, title: "this one is BAD" })
check("the validator refused the function tool's write", fnBad.isError === true && /BAD/.test(said(fnBad)), said(fnBad))
check("a refused function tool write left no row", count() === before && count(`external_id = 'fn-bad-${RUN}'`) === 0)
const direct = await http("/functions/v1/add-task", { method: "POST", token: alice, body: { external_id: `direct-${RUN}`, title: "direct" } })
check("a direct call to the function with a plain session token is refused 403", direct.status === 403, `${direct.status} ${JSON.stringify(direct.json).slice(0, 200)}`)
check("the refused direct call wrote nothing", count(`external_id = 'direct-${RUN}'`) === 0)

// ---------------------------------------------------------------- 3b. a model that keeps drafts (N-T20)
// The live row of a drafts model changes only by publishing: a plain INSERT with RETURNING is refused
// when the read rule hides unpublished rows, and a plain UPDATE is refused by refuse_live_edit. The
// tools must go through create_record and create_draft.
const noteCreate = await call(client, "note_create", { title: `note-${RUN}`, body: "first" })
check("note_create on a drafts model succeeds", !noteCreate.isError, noteCreate.structuredContent ?? said(noteCreate))
const noteRows = () => sql(`select id, title, body from public.note where title = 'note-${RUN}'`)
check("note_create wrote the record", noteRows().length === 1, noteRows())
const noteId = noteRows()[0]?.[0]
const noteUpdate = await call(client, "note_update", { id: noteId, title: `note-${RUN}`, body: "second" })
check("note_update on a drafts model succeeds", !noteUpdate.isError, noteUpdate.structuredContent ?? said(noteUpdate))
check("note_update saved a draft and left the live row alone", sql(`select count(*) from public.note_versions where record_id = '${noteId}' and status = 'draft' and data->>'body' = 'second'`)[0]?.[0] === "1" && noteRows()[0]?.[2] === "first", sql(`select * from public.note_versions where record_id = '${noteId}'`))
// ---------------------------------------------------------------- 4. SQL tools
const bobEmail = `bob-${RUN}@example.com`
const bob = await userSession(bobEmail)
const bobClient = await connect(new Provider(bob, "p3-bob"))
await call(bobClient, "task_create", { external_id: `bob-${RUN}-0`, title: "bob private task", status: "open" })
const aliceOpen = await call(client, "tasks_by_status", { status: "open", max_rows: 50 })
const aliceRows = rowsOf(aliceOpen)
check("SQL tool returns the caller's rows (alice's open tasks)", !aliceOpen.isError && aliceRows.length >= 4 && aliceRows.every((r) => !String(r.external_id).startsWith("bob-")), `${aliceRows.length} rows ${said(aliceOpen)}`)
const bobOpen = await call(bobClient, "tasks_by_status", { status: "open", max_rows: 50 })
check("SQL tool returns only bob's row to bob", rowsOf(bobOpen).length === 1 && rowsOf(bobOpen)[0].external_id === `bob-${RUN}-0`, said(bobOpen))
const capped = await call(client, "tasks_by_status", { status: "open", max_rows: 2 })
check("SQL tool honours its integer input", rowsOf(capped).length === 2, said(capped))
const injected = await call(client, "tasks_by_status", { status: "'; drop table public.task; --", max_rows: 5 })
check("an injection string is a value: no rows, table intact", !injected.isError && rowsOf(injected).length === 0 && count() > 0, said(injected))
const badType = await call(client, "tasks_by_status", { status: "open", max_rows: 1.5 })
check("an integer input given 1.5 is refused", badType.isError === true, said(badType))
const extra = await call(client, "tasks_by_status", { status: "open", max_rows: 1, nope: true })
check("an unknown argument is refused", extra.isError === true, said(extra))

sql(`update public.task set secret_note = 'classified' where external_id like '%${RUN}%'`)
const scores = await call(client, "task_scores", {})
const scoreRows = rowsOf(scores)
check("SQL tool reading a masked field returns it masked (null for a non-admin)", !scores.isError && scoreRows.length > 0 && scoreRows.every((r) => r.secret_note === null || r.secret_note === undefined), `${JSON.stringify(scoreRows.slice(0, 2))}`)
check("the field really holds a value (the mask is doing the hiding)", count(`secret_note = 'classified' and external_id like '%${RUN}%'`) > 0)

const adminTool = await call(client, "admin_count", {})
check("a Role<admin> tool is refused for a non-admin", adminTool.isError === true && /forbidden|not allowed|access/i.test(said(adminTool)), said(adminTool))
const sneaky = await call(client, "sneaky_write", {})
check("a STABLE function that writes through EXECUTE fails through the agent", sneaky.isError === true, said(sneaky))
check("the sneaky write left the table unchanged", count("external_id = 'sneaky'") === 0)

const rpcAlice = await http("/rest/v1/rpc/tasks_by_status", { method: "POST", token: alice, body: { status: "open", max_rows: 1 } })
check("a raw /rest/v1/rpc/<tool> with a session token is refused", rpcAlice.status >= 400 && rpcAlice.status !== 500, `${rpcAlice.status} ${JSON.stringify(rpcAlice.json).slice(0, 160)}`)
const rpcProfile = await http("/rest/v1/rpc/tasks_by_status", { method: "POST", token: alice, headers: { "content-profile": "supatype_mcp" }, body: { status: "open", max_rows: 1 } })
check("the same with Content-Profile: supatype_mcp is refused", rpcProfile.status >= 400 && rpcProfile.status !== 500, `${rpcProfile.status} ${JSON.stringify(rpcProfile.json).slice(0, 160)}`)
const rpcMcp = await http("/rest/v1/rpc/tasks_by_status", { method: "POST", token: prov.tok.access_token, body: { status: "open", max_rows: 1 } })
check("the same with the agent's own MCP token is refused", rpcMcp.status >= 400 && rpcMcp.status !== 500, `${rpcMcp.status} ${JSON.stringify(rpcMcp.json).slice(0, 160)}`)

// An admin: the Role<admin> tool runs, and the masked field is no longer masked.
const adminSess = await userSession(`admin-${RUN}@example.com`, { role: "admin" })
const adminClient = await connect(new Provider(adminSess, "p3-admin"))
await call(adminClient, "task_create", { external_id: `adm-${RUN}-0`, title: "admin task", status: "open" })
sql(`update public.task set secret_note = 'classified' where external_id = 'adm-${RUN}-0'`)
const adminOk = await call(adminClient, "admin_count", {})
check("a Role<admin> tool runs for an admin", !adminOk.isError && JSON.stringify(dataOf(adminOk) ?? textOf(adminOk)).includes("1"), said(adminOk))
const adminScores = rowsOf(await call(adminClient, "task_scores", {}))
check("an admin sees the masked field through the SQL tool", adminScores.some((r) => r.secret_note === 'classified'), JSON.stringify(adminScores.slice(0, 2)))

// ---------------------------------------------------------------- 5. output cap
const dump = await call(client, "task_dump", {})
const dumpText = textOf(dump)
check("a tool is cut at its maxOutputBytes (1024)", !dump.isError && Buffer.byteLength(dumpText) <= 1024 + 200 && /cut at 1024 bytes/.test(dumpText), `${Buffer.byteLength(dumpText)} bytes, ends ${JSON.stringify(dumpText.slice(-80))}`)
check("a cut answer carries no structuredContent", dump.structuredContent === undefined)

// ---------------------------------------------------------------- 6. runtime switch (phase 2 and tools)
const cfg = await http("/admin/v1/config/mcp", { token: env.SERVICE_ROLE_KEY, apikey: env.SERVICE_ROLE_KEY })
check("admin reads the MCP config, with its tools", cfg.status === 200 && JSON.stringify(cfg.json?.tools ?? []).includes("tasks_by_status"), `${cfg.status} ${JSON.stringify(cfg.json?.tools ?? cfg.json).slice(0, 300)}`)
const off = await adminConfig({ Task: ["delete"], task_dump: "all" })
check("admin switches Task delete and the task_dump tool off at run time", off.status === 200, `${off.status} ${JSON.stringify(off.json).slice(0, 200)}`)
await sleep(6500)
const afterOff = await toolNames(client)
check("task_delete and task_dump leave tools/list within the 5 s tool cache", !afterOff.includes("task_delete") && !afterOff.includes("task_dump") && afterOff.includes("task_create"), afterOff)
const victim = rowsOf(page1)[0]
const delOff = await call(client, "task_delete", { id: victim?.id, confirm: true })
check("a delete called directly is refused while switched off", delOff.isError === true && count(`id = '${victim?.id}'`) === 1, said(delOff))
const dumpOff = await call(client, "task_dump", {})
check("a switched-off custom tool called directly is refused", dumpOff.isError === true, said(dumpOff))
const back = await adminConfig({})
check("switches cleared", back.status === 200, String(back.status))
await sleep(6500)
check("both tools are back in tools/list", (await toolNames(client)).includes("task_dump") && (await toolNames(client)).includes("task_delete"))

// ---------------------------------------------------------------- 7. bulk upsert
const existingKeys = Array.from({ length: 20 }, (_, i) => `bulk-e${String(i).padStart(2, "0")}-${RUN}`)
for (const key of existingKeys) await call(client, "task_create", { external_id: key, title: `existing ${key}`, status: "open" })
check("20 existing records, each stamped 100 by the insert hook", count(`external_id like 'bulk-e%-${RUN}' and internal_score = 100`) === 20)
const newKeys = Array.from({ length: 30 }, (_, i) => `bulk-n${String(i).padStart(2, "0")}-${RUN}`)
const mixed = [...newKeys.slice(0, 15), ...existingKeys.slice(0, 10), ...newKeys.slice(15), ...existingKeys.slice(10)]
const record = (key, i) => ({ external_id: key, title: key.includes("-e") ? `updated ${key}` : `new ${key}`, status: "done" })
const goodBatch = mixed.map(record)
const badBatch = goodBatch.map((r, i) => (i === 36 ? { ...r, title: "record 37 is BAD" } : r))
const rowsBefore = count()
const bad = await call(client, "task_bulk", { records: badBatch })
check("a bad record 37 refuses the whole bulk call and names the key", bad.isError === true && said(bad).includes(mixed[36]), said(bad))
check("the table is unchanged after the refused bulk call", count() === rowsBefore && count(`external_id like 'bulk-n%-${RUN}'`) === 0 && count(`external_id like 'bulk-e%-${RUN}' and title like 'updated%'`) === 0, { rows: count(), before: rowsBefore })
const tooMany = await call(client, "task_bulk", { records: [...goodBatch, record(`bulk-x-${RUN}`, 50)] })
check("51 records are refused", tooMany.isError === true, said(tooMany))
check("the 51 record call wrote nothing", count() === rowsBefore)
const dupes = await call(client, "task_bulk", { records: [goodBatch[0], goodBatch[0]] })
check("a key listed twice is refused", dupes.isError === true, said(dupes))
const good = await call(client, "task_bulk", { records: goodBatch })
const outcomes = rowsOf(good)
check("bulk of 30 new and 20 existing succeeds and answers in request order", !good.isError && outcomes.length === 50 && outcomes.every((o, i) => o.key === mixed[i]), said(good))
check("30 created and 20 updated", outcomes.filter((o) => o.outcome === "created").length === 30 && outcomes.filter((o) => o.outcome === "updated").length === 20, JSON.stringify(outcomes.slice(0, 2)))
check("the insert hook ran on the 30 new rows only (score 100)", count(`external_id like 'bulk-n%-${RUN}' and internal_score = 100`) === 30)
check("the update hook ran on the 20 existing rows only (score 200)", count(`external_id like 'bulk-e%-${RUN}' and internal_score = 200 and title like 'updated%'`) === 20 && count(`external_id like '%${RUN}%' and internal_score = 200`) === 20, sql(`select internal_score, count(*) from public.task group by 1 order by 1`))
check("every bulk row belongs to alice", count(`external_id like 'bulk-%-${RUN}' and owner_id = (select id from auth.users where email = '${aliceEmail}')`) === 50)
const bobHijack = await call(bobClient, "task_bulk", { records: [{ external_id: newKeys[0], title: "bob takes it", status: "open" }] })
check("bob cannot upsert onto a key alice owns", bobHijack.isError === true && count(`external_id = '${newKeys[0]}' and title like 'new%'`) === 1, said(bobHijack))

// ---------------------------------------------------------------- 8. confirmation by input request
const delTarget = async (label) => {
  await call(client, "task_create", { external_id: `del-${label}-${RUN}`, title: `to delete ${label}`, status: "open" })
  return sql(`select id from public.task where external_id = 'del-${label}-${RUN}'`)[0]?.[0]
}
const accessToken = prov.tok.access_token
const idAsk = await delTarget("ask")
const ask = await rawCall(accessToken, "task_delete", { id: idAsk })
const asked = ask.result?.inputRequests?.confirm?.params
check("2026-07-28 client with elicitation is asked first, not refused", ask.result?.resultType === "input_required" && asked?.mode === "form" && typeof ask.result?.requestState === "string", JSON.stringify({ ...ask.result, requestState: ask.result?.requestState?.slice(0, 12) }))
check("the question names the record", /Delete/.test(asked?.message ?? ""), asked?.message)
check("nothing was deleted before the answer", count(`id = '${idAsk}'`) === 1)
const decline = await rawCall(accessToken, "task_delete", { id: idAsk }, { extra: { inputResponses: { confirm: { action: "decline" } }, requestState: ask.result?.requestState } })
check("a decline deletes nothing and is not an error", decline.result?.isError !== true && count(`id = '${idAsk}'`) === 1, JSON.stringify(decline.body).slice(0, 300))
const wrongState = await rawCall(accessToken, "task_delete", { id: idAsk, title: "x" }, { extra: { inputResponses: { confirm: { action: "accept", content: { confirm: true } } }, requestState: ask.result?.requestState } })
check("a state from another call's arguments is refused", wrongState.result?.isError === true || wrongState.error !== undefined, JSON.stringify(wrongState.body).slice(0, 300))
const accept = await rawCall(accessToken, "task_delete", { id: idAsk }, { extra: { inputResponses: { confirm: { action: "accept", content: { confirm: true } } }, requestState: ask.result?.requestState } })
check("an accept runs the delete", accept.result?.isError !== true && count(`id = '${idAsk}'`) === 0, JSON.stringify(accept.body).slice(0, 300))
const idOld = await delTarget("old")
const oldNoConfirm = await call(client, "task_delete", { id: idOld })
check("an older client still needs confirm: a call without it is refused", oldNoConfirm.isError === true && /confirm/.test(said(oldNoConfirm)) && count(`id = '${idOld}'`) === 1, said(oldNoConfirm))
const oldConfirm = await call(client, "task_delete", { id: idOld, confirm: true })
check("an older client's delete with confirm: true runs", !oldConfirm.isError && count(`id = '${idOld}'`) === 0, said(oldConfirm))
const idNoElicit = await delTarget("noelicit")
const noElicit = await rawCall(accessToken, "task_delete", { id: idNoElicit }, { elicitation: false })
check("a 2026-07-28 client that cannot ask is told to pass confirm", noElicit.result?.isError === true && count(`id = '${idNoElicit}'`) === 1, JSON.stringify(noElicit.body).slice(0, 300))

// ---------------------------------------------------------------- 8b. nested writes (N-T2, N-T5, N-T10)
nested: {
// A parent and its children written in one call through mcp.children. The child's own rules judge each
// child, the foreign key is the parent's, and a refused row rolls the whole call back.
const ifaceRows = (where = "true") => sql(`select id, name from public.interface where ${where} order by name`)
const fieldRows = (ifaceId) => sql(`select id, name, type, interface_id from public.interface_field where interface_id = '${ifaceId}' order by name`)
const ifaceId = (name) => sql(`select id from public.interface where name = '${name}'`)[0]?.[0]
const textOfErr = (r) => JSON.stringify(r.content ?? r.thrown ?? r.error ?? "")

const nameA = `iface-a-${RUN}`
const nameB = `iface-b-${RUN}`
const createA = await call(client, "interface_create", {
  name: nameA,
  fields: [{ name: "alpha", type: "text" }, { name: "beta", type: "number" }, { name: "gamma", type: "money" }],
})
check("N-T2 interface_create with 3 children succeeds", !createA.isError, createA.structuredContent ?? said(createA))
const idA = ifaceId(nameA)
if (idA === undefined) {
  check("N-T2 the rest of the nested cases need the first create to have written a parent", false, "no interface row")
  break nested
}
const fieldsA = idA ? fieldRows(idA) : []
check("N-T2 the parent and all 3 children were written, each pointing at the new parent", idA !== undefined && fieldsA.length === 3 && fieldsA.every((f) => f[3] === idA), fieldsA)
const createdIds = JSON.stringify(createA.structuredContent ?? {})
check("N-T2 the answer lists the 3 created children", fieldsA.every((f) => createdIds.includes(f[0])), createdIds.slice(0, 300))

const createB = await call(client, "interface_create", { name: nameB, fields: [{ name: "bravo", type: "text" }] })
const idB = ifaceId(nameB)
const fieldB = idB ? fieldRows(idB) : []
check("a second interface with one child is written (the other parent for the isolation cases)", !createB.isError && fieldB.length === 1, createB.structuredContent ?? said(createB))

// A child refused by its own rule (type date) rolls the whole create back: no parent left behind.
const nameBad = `iface-bad-${RUN}`
const createBad = await call(client, "interface_create", {
  name: nameBad,
  fields: [{ name: "ok1", type: "text" }, { name: "ok2", type: "number" }, { name: "forbidden", type: "date" }],
})
check("a child refused by its own rule refuses the whole create and names the child", createBad.isError === true && /fields\.create\[2\]/.test(textOfErr(createBad)), said(createBad))
check("the refused create left no parent and no children", ifaceRows(`name = '${nameBad}'`).length === 0 && sql(`select count(*) from public.interface_field where name in ('ok1','ok2','forbidden')`)[0][0] === "0")

const tooManyKids = await call(client, "interface_create", {
  name: `iface-many-${RUN}`,
  fields: Array.from({ length: 6 }, (_, i) => ({ name: `k${i}`, type: "text" })),
})
check("more children than max (5) is refused and writes nothing", tooManyKids.isError === true && ifaceRows(`name = 'iface-many-${RUN}'`).length === 0, said(tooManyKids))

const [fA1, fA2, fA3] = fieldsA.map((f) => f[0])
const fieldB1 = fieldB[0]?.[0]

// N-T5: a child key of another parent, even one the caller owns, is not found under this parent.
const hijackUpdate = await call(client, "interface_update", { id: idA, name: "renamed-by-hijack", fields: { update: [{ id: fieldB1, name: "hijacked" }] } })
check("N-T5 updating a child key of another parent is refused not_found with its path", hijackUpdate.isError === true && /not_found|not found/i.test(textOfErr(hijackUpdate)) && /fields\.update\[0\]/.test(textOfErr(hijackUpdate)), said(hijackUpdate))
const hijackDelete = await call(client, "interface_update", { id: idA, fields: { delete: [{ id: fieldB1 }] }, confirm: true })
check("N-T5 deleting a child key of another parent is refused not_found with its path", hijackDelete.isError === true && /not_found|not found/i.test(textOfErr(hijackDelete)) && /fields\.delete\[0\]/.test(textOfErr(hijackDelete)), said(hijackDelete))
check("N-T5 both parents and all their children are unchanged", ifaceRows(`id = '${idA}'`)[0]?.[1] === nameA && fieldRows(idB)[0]?.[1] === "bravo" && fieldRows(idB).length === 1 && fieldRows(idA).length === 3)

// A child refused by its own rule on update rolls the parent change and the other children back.
const ruleUpdate = await call(client, "interface_update", {
  id: idA, name: "renamed-by-rule-test",
  fields: { update: [{ id: fA1, name: "alpha-2" }], create: [{ name: "fine", type: "text" }, { name: "nope", type: "date" }] },
})
check("a child refused by its own rule refuses the whole update and names the child", ruleUpdate.isError === true && /fields\.create\[1\]/.test(textOfErr(ruleUpdate)), said(ruleUpdate))
check("the refused update changed nothing: parent name, child names and child count", ifaceRows(`id = '${idA}'`)[0]?.[1] === nameA && fieldRows(idA).length === 3 && fieldRows(idA).every((f, i) => f[1] === fieldsA[i][1]), { parent: ifaceRows(`id = '${idA}'`), kids: fieldRows(idA) })

// Bob may not write children through alice's interface: the parent's update rule decides.
const bobKid = await call(bobClient, "interface_update", { id: idA, fields: { create: [{ name: "bob-field", type: "text" }] } })
check("a user who may not update the parent cannot add children to it", bobKid.isError === true && fieldRows(idA).length === 3, said(bobKid))

// One call with create, update and delete lists, and the parent's own field.
const nameA2 = `iface-a2-${RUN}`
const mixedUpdate = await call(client, "interface_update", {
  id: idA, name: nameA2, confirm: true,
  fields: { create: [{ name: "delta", type: "text" }], update: [{ id: fA1, name: "alpha-2" }], delete: [{ id: fA3 }] },
})
check("N-T2 update with create, update and delete lists in one call succeeds", !mixedUpdate.isError, mixedUpdate.structuredContent ?? said(mixedUpdate))
const afterMixed = fieldRows(idA)
check("the parent was renamed, one child added, one renamed, one deleted, one left alone", ifaceRows(`id = '${idA}'`)[0]?.[1] === nameA2 && afterMixed.map((f) => f[1]).join() === "alpha-2,beta,delta" && afterMixed.every((f) => f[3] === idA), afterMixed)
const answered = JSON.stringify(mixedUpdate.structuredContent ?? {})
check("the answer names the created, updated and deleted children", answered.includes("created") && answered.includes("updated") && answered.includes("deleted") && answered.includes(fA3), answered.slice(0, 300))

// N-T10: child deletes ask first. The SDK client here has no elicitation, so it must pass confirm.
const [kidA2] = afterMixed.map((f) => f[0])
const noConfirm = await call(client, "interface_update", { id: idA, fields: { delete: [{ id: fA2 }] } })
check("N-T10 a child delete without confirm is refused asking for confirm", noConfirm.isError === true && /confirm/.test(said(noConfirm)) && fieldRows(idA).length === 3, said(noConfirm))
const askKid = await rawCall(accessToken, "interface_update", { id: idA, fields: { delete: [{ id: fA2 }] } })
const askedKid = askKid.result?.inputRequests?.confirm?.params
check("N-T10 a client with elicitation is asked once, naming the delete", askKid.result?.resultType === "input_required" && askedKid?.mode === "form" && /Delete/.test(askedKid?.message ?? ""), askedKid?.message ?? JSON.stringify(askKid.body).slice(0, 300))
check("N-T10 nothing was deleted before the answer", fieldRows(idA).length === 3)
const declineKid = await rawCall(accessToken, "interface_update", { id: idA, fields: { delete: [{ id: fA2 }] } }, { extra: { inputResponses: { confirm: { action: "decline" } }, requestState: askKid.result?.requestState } })
check("N-T10 a decline writes nothing and is not an error", declineKid.result?.isError !== true && fieldRows(idA).length === 3, JSON.stringify(declineKid.body).slice(0, 300))
const acceptKid = await rawCall(accessToken, "interface_update", { id: idA, fields: { delete: [{ id: fA2 }] } }, { extra: { inputResponses: { confirm: { action: "accept", content: { confirm: true } } }, requestState: askKid.result?.requestState } })
check("N-T10 an accept runs the whole call once", acceptKid.result?.isError !== true && fieldRows(idA).length === 2 && !fieldRows(idA).some((f) => f[0] === fA2), JSON.stringify(acceptKid.body).slice(0, 300))
const withConfirm = await call(client, "interface_update", { id: idA, fields: { delete: [{ id: kidA2 }] }, confirm: true })
check("N-T10 a child delete with confirm: true runs", !withConfirm.isError && fieldRows(idA).length === 1 && !fieldRows(idA).some((f) => f[0] === kidA2), said(withConfirm))
check("the other parent's children were never touched by any of this", fieldRows(idB).length === 1 && fieldRows(idB)[0][1] === "bravo")
}

// ---------------------------------------------------------------- 9. isolation, limits, MCP keys (phase 2)
const bobList = await call(bobClient, "task_list", { limit: 100 })
check("bob's agent sees none of alice's tasks", !bobList.isError && rowsOf(bobList).every((r) => String(r.external_id).startsWith("bob-")), `${rowsOf(bobList).length} rows`)
// Server 2.39.0 queues calls for a turn instead of refusing them. With perUserInFlight 2, all 8
// fast reads wait and answer; only a call that waits over 5 s is refused.
const burst = await Promise.all(Array.from({ length: 8 }, () => call(bobClient, "task_list", { limit: 1 })))
const burstErrors = burst.filter((r) => r.isError)
check("perUserInFlight 2 makes a burst of 8 wait for a turn and all answer", burstErrors.length === 0 && burst.every((r) => rowsOf(r).length === 1), `${burstErrors.length} failed: ${burstErrors[0] ? said(burstErrors[0]) : ""}`)
await sleep(1500)

const mkKey = async (scopes) => {
  const key = await http("/auth/v1/user/mcp-keys", { method: "POST", token: alice, body: { name: `e2e-${scopes.length}`, scopes } })
  return { status: key.status, secret: [key.json?.key, key.json?.secret, key.json?.token].find((v) => typeof v === "string"), keys: Object.keys(key.json ?? {}) }
}
const ro = await mkKey(["mcp:read"])
check("alice makes a read-only MCP key", ro.status < 300 && ro.secret?.startsWith("stmcp_"), `${ro.status} ${ro.keys}`)
if (ro.secret) {
  const keyClient = new Client({ name: "key-agent", version: "1.0.0" })
  await keyClient.connect(new StreamableHTTPClientTransport(MCP, { requestInit: { headers: { authorization: `Bearer ${ro.secret}` } } }))
  const keyTools = await toolNames(keyClient)
  check("a read-only key sees only read tools", JSON.stringify(keyTools) === JSON.stringify(["admin_count", "interface_field_get", "interface_field_list", "interface_get", "interface_list", "note_get", "note_list", "sneaky_write", "task_dump", "task_get", "task_list", "task_scores", "tasks_by_status", "whoami"]), keyTools)
  const keyWrite = await call(keyClient, "task_create", { external_id: `nope-${RUN}`, title: "nope", status: "open" })
  check("a write with the read-only key is refused", keyWrite.isError === true && count(`external_id = 'nope-${RUN}'`) === 0, said(keyWrite))
  const keyFn = await call(keyClient, "add_task", { external_id: `nope2-${RUN}`, title: "nope" })
  check("a writing custom tool with the read-only key is refused", keyFn.isError === true && count(`external_id = 'nope2-${RUN}'`) === 0, said(keyFn))
}

// ---------------------------------------------------------------- 10. real Claude Code
if (withClaude) {
  const rw = await mkKey(["mcp:read", "mcp:write"])
  check("alice makes a read and write MCP key for Claude Code", rw.status < 300 && rw.secret?.startsWith("stmcp_"), `${rw.status} ${rw.keys}`)
  const cfgPath = join(projDir, "..", `claude-mcp-${RUN}.json`)
  writeFileSync(cfgPath, JSON.stringify({ mcpServers: { acme: { type: "http", url: `${BASE}/mcp/v1`, headers: { Authorization: `Bearer ${rw.secret}` } } } }))
  const prompt = [
    "You have the acme MCP tools. Do exactly two things and then stop.",
    "1. Call the tasks_by_status tool with status open and max_rows 3, and tell me the external_id of each task it returns.",
    `2. Call the task_bulk tool once with these 3 records: external_id claude-${RUN}-1 title "Claude one" status open; external_id claude-${RUN}-2 title "Claude two" status done; external_id ${existingKeys[0]} title "Claude retitled" status done.`,
    "Then reply with one line: the number of records created and the number updated.",
  ].join("\n")
  const tools = "mcp__acme__tasks_by_status,mcp__acme__task_bulk"
  const out = spawnSync("claude", ["-p", prompt, "--mcp-config", cfgPath, "--strict-mcp-config", "--model", "haiku", "--allowedTools", tools, "--output-format", "json"], {
    encoding: "utf8", timeout: 240_000, cwd: join(projDir, ".."),
  })
  writeFileSync(join(projDir, "..", `claude-run-${RUN}.json`), out.stdout ?? "")
  let answer = ""
  try { answer = JSON.parse(out.stdout).result } catch { answer = `${out.stdout}\n${out.stderr}` }
  console.log(`claude answer: ${JSON.stringify(answer)}`)
  check("Claude Code ran and answered", out.status === 0 && answer.length > 0, `exit ${out.status} ${String(answer).slice(0, 200)}`)
  check("Claude's bulk call created 2 and updated 1 in the database", count(`external_id in ('claude-${RUN}-1','claude-${RUN}-2')`) === 2 && count(`external_id = '${existingKeys[0]}' and title = 'Claude retitled'`) === 1, sql(`select external_id, title, status, internal_score from public.task where external_id like 'claude-${RUN}-%' or external_id = '${existingKeys[0]}' order by 1`))
  check("the hooks ran on Claude's rows (100 on new, 200 on the updated one)", count(`external_id like 'claude-${RUN}-%' and internal_score = 100`) === 2 && count(`external_id = '${existingKeys[0]}' and internal_score = 200`) === 1)
}

const failed = results.filter((r) => !r.ok).length
console.log(`\n${results.length - failed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
