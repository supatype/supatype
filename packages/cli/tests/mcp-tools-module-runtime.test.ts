import { afterEach, describe, expect, it, vi } from "vitest"
import { runInNewContext } from "node:vm"
import ts from "typescript"
import { mcpToolsModuleSource } from "../src/mcp-tools-generator.js"
import type { ExtractedSchemaAstV2 } from "@supatype/schema-extract/schema-ast-v2"

// The generated mcpTool() runs in the functions worker. It knows the caller only by asking the auth
// server about the bearer the request carries: no header the gateway signs, and no JWT secret.

type Handler = (req: Request, fn?: { url?: string; anonKey?: string; functionName: string }) => Promise<Response>
interface Caller { id: string; email: string | null; clientId: string; scopes: string[]; tool: string }
type Wrapper = (handler: (input: unknown, caller: Caller, req: Request) => unknown) => Handler

const AST: ExtractedSchemaAstV2 = {
  astVersion: 2,
  models: [],
  mcpTools: [
    {
      name: "summarise_week",
      description: "Summarise",
      backing: { kind: "function", function: "summarise-week" },
      input: { type: "object", properties: {}, required: [], additionalProperties: false },
      access: { kind: "logged_in" },
      read_only: true,
      destructive: false,
      confirm: false,
      max_output_bytes: 131072,
    },
  ],
}

/** The generated module, compiled and loaded with the worker's `Deno` global stubbed. */
function loadMcpTool(env: Record<string, string> = {}, ast: ExtractedSchemaAstV2 = AST): Wrapper {
  const js = ts.transpileModule(mcpToolsModuleSource(ast), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports: { mcpTool?: Wrapper } = {}
  runInNewContext(js, { exports, Deno: { env: { get: (name: string) => env[name] } }, atob, TextDecoder, Response, Headers, Request, fetch: (url: string, init?: RequestInit) => globalThis.fetch(url, init) })
  if (exports.mcpTool === undefined) throw new Error("the module exports no mcpTool")
  return exports.mcpTool
}

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url")
const token = (claims: Record<string, unknown>): string => `${b64({ alg: "HS256" })}.${b64(claims)}.signature`

const request = (bearer: string | null, tool = "summarise_week"): Request =>
  new Request("http://worker/functions/v1/summarise-week", {
    method: "POST",
    headers: { "X-Supatype-Mcp-Tool": tool, ...(bearer !== null && { Authorization: `Bearer ${bearer}` }) },
    body: JSON.stringify({ since: "2026-01-01" }),
  })

const FN = { url: "http://kong:8100", anonKey: "anon-key", functionName: "summarise-week" }

/** The token the server mints for a function tool call: it names the tool and carries the scopes. */
const minted = (claims: Record<string, unknown> = {}): string => token({ supatype_mcp_tool: "summarise_week", ...claims })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("the caller of a function tool", () => {
  it("is the user the auth server accepts the bearer for, with client_id from that token", async () => {
    const fetched: Array<{ url: string; auth: string | null }> = []
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      fetched.push({ url, auth: new Headers(init.headers).get("authorization") })
      return Response.json({ id: "user-1", email: "a@example.com" })
    })
    const seen: Caller[] = []
    const bearer = minted({ sub: "someone-else", client_id: "claude-desktop", scopes: ["mcp:read", "mcp:write"] })
    const res = await loadMcpTool()((input, caller) => (seen.push(caller), { input }))(request(bearer), FN)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ input: { since: "2026-01-01" } })
    expect(fetched).toEqual([{ url: "http://kong:8100/auth/v1/user", auth: `Bearer ${bearer}` }])
    expect(seen).toEqual([{ id: "user-1", email: "a@example.com", clientId: "claude-desktop", scopes: ["mcp:read", "mcp:write"], tool: "summarise_week" }])
  })

  it("is refused with 401 when the auth server does not accept the bearer, and the handler never runs", async () => {
    vi.stubGlobal("fetch", async () => new Response("no", { status: 401 }))
    const handler = vi.fn()
    const res = await loadMcpTool()(handler)(request(minted({ client_id: "forged" })), FN)
    expect(res.status).toBe(401)
    expect(handler).not.toHaveBeenCalled()
  })

  it("is refused with 401 when the request carries no bearer, without asking the auth server", async () => {
    const fetcher = vi.fn()
    vi.stubGlobal("fetch", fetcher)
    const res = await loadMcpTool()(vi.fn())(request(null), FN)
    expect(res.status).toBe(401)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it("finds the auth server from SUPATYPE_URL when the context names none", async () => {
    const urls: string[] = []
    vi.stubGlobal("fetch", async (url: string) => (urls.push(url), Response.json({ id: "u", email: null })))
    await loadMcpTool({ SUPATYPE_URL: "http://stack:8100/" })(() => null)(request(minted()), { functionName: "summarise-week" })
    expect(urls).toEqual(["http://stack:8100/auth/v1/user"])
  })

  it("refuses a plain session token with 403, whatever the auth server says, and never calls the handler", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ id: "user-1", email: null }))
    const handler = vi.fn()
    const res = await loadMcpTool()(handler)(request(token({ sub: "user-1", client_id: "app" })), FN)
    expect(res.status).toBe(403)
    expect(handler).not.toHaveBeenCalled()
  })

  it("refuses a token minted for another tool, and a header that names a tool the token does not", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ id: "user-1", email: null }))
    const handler = vi.fn()
    const run = loadMcpTool()(handler)
    expect((await run(request(minted({ supatype_mcp_tool: "close_sprint" }), "close_sprint"), FN)).status).toBe(403)
    expect((await run(request(minted(), "close_sprint"), FN)).status).toBe(403)
    expect((await run(request(minted()), { ...FN, functionName: "other-function" })).status).toBe(403)
    expect(handler).not.toHaveBeenCalled()
  })

  it("accepts any of the tools a function backs, and no tool it does not", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ id: "user-1", email: null }))
    const two: ExtractedSchemaAstV2 = { ...AST, mcpTools: [...(AST.mcpTools ?? []), ...(AST.mcpTools ?? []).map((tool) => ({ ...tool, name: "summarise_month" }))] }
    const run = loadMcpTool({}, two)(() => "ok")
    expect((await run(request(minted({ supatype_mcp_tool: "summarise_month" }), "summarise_month"), FN)).status).toBe(200)
    expect((await run(request(minted()), FN)).status).toBe(200)
    expect((await run(request(minted({ supatype_mcp_tool: "x" }), "x"), FN)).status).toBe(403)
  })

  it("takes scopes only from the scopes array", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ id: "user-1", email: null }))
    const seen: Caller[] = []
    await loadMcpTool()((_input, caller) => (seen.push(caller), null))(request(minted({ scope: "mcp:write" })), FN)
    expect(seen[0]?.scopes).toEqual([])
  })
})
