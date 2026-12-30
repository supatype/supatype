/**
 * The MCP server behind `supatype mcp`: tools over the project in `cwd`.
 *
 * Stdout is the protocol, so nothing may print to it while this runs. {@link keepStdoutForProtocol}
 * sends every `console.log`, `console.info` and `console.debug` from the code the tools call to
 * stderr, where an MCP client shows server logs.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js"
import { parseJsonObject } from "@supatype/shared"
import { z } from "zod"
import { cliPackageVersion } from "../cli-package-version.js"
import { errorMessage } from "../error-message.js"
import { pushProject, type PushDeps } from "../push-project.js"
import { DOC_RESULTS } from "./docs-search.js"
import { MAX_LOG_TAIL, getDiff, getDocs, getLogs, getSchema, getStatus, previewAppMcp, runGenerateTypes } from "./tools.js"

/** What a tool call answers: its data as JSON text and as structured content, or an error. */
interface ToolReply {
  [key: string]: unknown
  content: Array<{ type: "text"; text: string }>
  structuredContent?: Record<string, unknown>
  isError?: boolean
}

/** A tool's data as a reply. Structured content is an object; the text is the same data. */
function ok(data: object): ToolReply {
  const parsed = parseJsonObject(JSON.stringify(data))
  if (!parsed.ok) throw new Error("A tool answered something that is not a JSON object.")
  const structured = parsed.value
  return { content: [{ type: "text", text: JSON.stringify(structured, null, 2) }], structuredContent: structured }
}

/** A failed tool as a reply carrying the real message; the server keeps running. */
function failed(err: unknown): ToolReply {
  return { content: [{ type: "text", text: errorMessage(err) }], isError: true }
}

/** Runs a tool body and turns whatever it throws into an error reply. */
async function reply(work: () => Promise<object> | object): Promise<ToolReply> {
  try {
    return ok(await work())
  } catch (err) {
    return failed(err)
  }
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const
const LOCAL_WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const

/** Applies a schema to a database, which can drop data: the client is told so and may ask before it calls. */
const DESTRUCTIVE_WRITE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } as const

/** A tool's title and its hints, with the title set both as the registration's `title` and in `annotations.title`. */
function titled<Hints extends object>(title: string, hints: Hints): { title: string; annotations: Hints & { title: string } } {
  return { title, annotations: { ...hints, title } }
}

const DURATION = /^(\d+[smhd])+$/

const ENV_ARG = z.string().optional().describe("Target environment name when the project is linked")

type ToolContext = { server: McpServer; cwd: string; deps: { push?: PushDeps } }

function registerReadTools({ server, cwd }: ToolContext): void {
  server.registerTool(
    "get_schema",
    {
      description: "The project's schema: models, fields, and access rules, and the names of its buckets, channels, topics and queues, as compiled from the schema files.",
      ...titled("Get the schema", READ_ONLY),
    },
    () => reply(() => getSchema(cwd)),
  )
  server.registerTool(
    "diff",
    {
      description:
        "What `supatype diff` shows: the operations a push would apply and the engine's warnings, with whether any is destructive. Changes nothing.",
      inputSchema: { env: ENV_ARG },
      ...titled("Diff the schema", READ_ONLY),
    },
    ({ env }) => reply(() => getDiff(cwd, env)),
  )
  server.registerTool(
    "status",
    {
      description: "What `supatype status` reports: the linked target, or the local stack's services.",
      inputSchema: { env: ENV_ARG },
      ...titled("Get the project status", READ_ONLY),
    },
    ({ env }) => reply(() => getStatus(cwd, env)),
  )
}

function registerPreviewAppMcp({ server, cwd }: ToolContext): void {
  server.registerTool(
    "preview_app_mcp",
    {
      description:
        "The tools the project's app MCP would serve to its own signed-in users, built from the local schema as a push builds it: each model's `mcp` block becomes <prefix>_list, _get, _create, _update, _delete and _publish tools, plus whoami. Shows the input schemas (list takes a cursor as well as an offset), the output schemas with each field's description, the output cap in bytes (131072: list drops records from the end and sets truncated, any other tool errors) and any warning (too many tools, mcp.app not enabled, no model exposed). Changes nothing.",
      ...titled("Preview the app MCP tools", READ_ONLY),
    },
    () => reply(() => previewAppMcp(cwd)),
  )
}

function registerGenerateTypes({ server, cwd }: ToolContext): void {
  server.registerTool(
    "generate_types",
    {
      description: "Regenerates the TypeScript types, client and hook types in the project, as `supatype generate`. Writes local files only.",
      ...titled("Generate the types", LOCAL_WRITE),
    },
    () => reply(() => runGenerateTypes(cwd)),
  )
}

function registerPush({ server, cwd, deps }: ToolContext): void {
  server.registerTool(
    "push",
    {
      description:
        "Applies the schema to the database, as `supatype push`. A diff that drops data, fills existing rows with a placeholder, lets a role do more on an existing table or locks a large table, and any push to a linked production environment, is refused with the diff unless confirmDestructive is true: show the user the operations first and only then pass it. Never prompts.",
      inputSchema: {
        env: ENV_ARG,
        confirmDestructive: z.boolean().optional().describe("The user has seen the operations and agreed to destructive changes and to a push to production"),
      },
      ...titled("Push the schema", DESTRUCTIVE_WRITE),
    },
    ({ env, confirmDestructive }) => reply(() => pushProject(cwd, { env, confirmDestructive }, deps.push)),
  )
}

function registerLogs({ server, cwd }: ToolContext): void {
  server.registerTool(
    "logs",
    {
      description: "Recent logs from the local Docker stack. Bounded and never followed.",
      inputSchema: {
        service: z.string().optional().describe("One compose service, such as db"),
        since: z.string().regex(DURATION).optional().describe("How far back, such as 5m or 1h"),
        tail: z.number().int().min(1).max(MAX_LOG_TAIL).optional().describe("Most recent lines to return, default 100"),
      },
      ...titled("Get the stack logs", READ_ONLY),
    },
    ({ service, since, tail }) => reply(() => getLogs(cwd, { service, since, tail })),
  )
}

function registerSearchDocs({ server }: ToolContext): void {
  server.registerTool(
    "search_docs",
    {
      description: `Searches the Supatype documentation bundled with this CLI. Returns the ${DOC_RESULTS} best sections with an excerpt each.`,
      inputSchema: { query: z.string().min(1).describe("Words to look for, such as 'row level security owner'") },
      ...titled("Search the docs", READ_ONLY),
    },
    ({ query }) => reply(() => getDocs(query)),
  )
}

/** The server with its tools registered, not yet connected to a transport. */
export function createMcpServer(cwd: string, deps: { push?: PushDeps } = {}): McpServer {
  const context: ToolContext = { server: new McpServer({ name: "supatype", version: cliPackageVersion() }), cwd, deps }
  for (const register of [registerReadTools, registerPreviewAppMcp, registerGenerateTypes, registerPush, registerLogs, registerSearchDocs]) register(context)
  return context.server
}

/** Sends console output that would reach stdout to stderr; returns what restores it. */
export function keepStdoutForProtocol(): () => void {
  const original = { log: console.log, info: console.info, debug: console.debug }
  const toStderr = (...args: unknown[]): void => console.error(...args)
  console.log = toStderr
  console.info = toStderr
  console.debug = toStderr
  return () => Object.assign(console, original)
}

/** Serves the project in `cwd` over `transport` (stdio by default) until the client disconnects. */
export async function runMcpServer(cwd: string, transport: Transport = new StdioServerTransport()): Promise<void> {
  const restore = keepStdoutForProtocol()
  const server = createMcpServer(cwd)
  const closed = new Promise<void>((resolve) => {
    transport.onclose = resolve
  })
  try {
    await server.connect(transport)
    await closed
  } finally {
    restore()
  }
}
