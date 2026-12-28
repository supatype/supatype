/**
 * The data behind each MCP tool. Every function returns plain data and prints nothing: stdout is
 * the protocol while the server runs. The commands' own data halves do the work; this file only
 * shapes what they return for an agent.
 */
import { loadConfig } from "../config.js"
import { diffProject, silentStep } from "../commands/diff.js"
import { generateTypes } from "../commands/generate.js"
import { pushAst } from "../commands/push.js"
import { DEFAULT_LOG_TAIL, recentLogs } from "../commands/logs.js"
import { collectStatus, type ProjectStatus } from "../commands/status.js"
import type { DiffResult } from "../engine-client.js"
import type { ExtractedSchemaAstV2, FieldAstV2, ModelAstV2 } from "@supatype/schema-extract/schema-ast-v2"
import { manifestMcpApp } from "@supatype/schema-extract/mcp-app-manifest"
import { appMcpPushReport, isAppMcpOn } from "../mcp-app-report.js"
import { APP_MCP_MAX_OUTPUT_BYTES, appMcpTools, type AppMcpTool } from "@supatype/shared"
import type { SupatypeProjectConfig } from "../project-config.js"
import { planFacts, type PlanFacts } from "../push-project.js"
import { DOC_RESULTS, searchDocs, type DocHit } from "./docs-search.js"

/** The most log lines one call may ask for, so a reply stays a size a model can read. */
export const MAX_LOG_TAIL = 1000

export interface FieldSummary {
  name: string
  kind: string
  required?: boolean
  primaryKey?: boolean
  target?: string
  values?: string[]
  default?: unknown
}

export interface ModelSummary {
  name: string
  table: string
  fields: FieldSummary[]
  /** The access rules as the schema compiled them, keyed by operation. */
  access: Record<string, unknown>
}

export interface SchemaSummary {
  models: ModelSummary[]
  buckets: string[]
  channels: string[]
  topics: string[]
  queues: string[]
  warnings: string[]
}

function fieldSummary(name: string, field: FieldAstV2): FieldSummary {
  const summary: FieldSummary = { name, kind: field.kind }
  if (field["required"] === true) summary.required = true
  if (field["primaryKey"] === true) summary.primaryKey = true
  if (typeof field["target"] === "string") summary.target = field["target"]
  if (Array.isArray(field["values"])) summary.values = field["values"].map(String)
  if (field["default"] !== undefined) summary.default = field["default"]
  return summary
}

function modelSummary(model: ModelAstV2): ModelSummary {
  return {
    name: model.name,
    table: model.annotations.db.tableName,
    fields: Object.entries(model.fields).map(([name, field]) => fieldSummary(name, field)),
    access: model.annotations.platform.access,
  }
}

/** The models, buckets, channels, topics and queues of a schema, in the order it declares them. */
function summarizeSchema(ast: ExtractedSchemaAstV2): SchemaSummary {
  return {
    models: ast.models.map(modelSummary),
    buckets: (ast.storageBuckets ?? []).map((bucket) => bucket.id),
    channels: (ast.channels ?? []).map((channel) => channel.name),
    topics: (ast.topics ?? []).map((topic) => topic.name),
    queues: (ast.queues ?? []).map((queue) => queue.name),
    warnings: ast.warnings ?? [],
  }
}

/** `get_schema`: the project's schema in `cwd`, loaded the way every command loads it. */
export function getSchema(cwd: string): SchemaSummary {
  const config = loadConfig(cwd)
  return summarizeSchema(pushAst(cwd, config))
}

/** The plan's facts, and the plan as the engine answered it, for what the summary leaves out (access, channels, renames). */
export type DiffReport = PlanFacts & { plan: DiffResult }

/** `diff`: what `supatype diff` shows, as data. */
export async function getDiff(cwd: string, env?: string): Promise<DiffReport> {
  const project = await diffProject(cwd, env === undefined ? {} : { env }, silentStep)
  return { ...planFacts(project), plan: project.diff }
}

/** `status`: what `supatype status` reports, as data. */
export function getStatus(cwd: string, env?: string): Promise<ProjectStatus> {
  return collectStatus(cwd, env === undefined ? {} : { env })
}

/** `generate_types`: writes what `supatype generate` writes and says what it wrote. */
export async function runGenerateTypes(cwd: string): Promise<{ written: string[] }> {
  return { written: await generateTypes(cwd) }
}

export interface LogsReport {
  tail: number
  service?: string
  since?: string
  output: string
}

/** `logs`: a bounded, never-followed read of the local stack's recent logs. */
export async function getLogs(
  cwd: string,
  args: { service?: string | undefined; since?: string | undefined; tail?: number | undefined },
): Promise<LogsReport> {
  const tail = Math.min(Math.max(Math.trunc(args.tail ?? DEFAULT_LOG_TAIL), 1), MAX_LOG_TAIL)
  const options = {
    tail,
    ...(args.service !== undefined && { service: args.service }),
    ...(args.since !== undefined && { since: args.since }),
  }
  const output = await recentLogs(cwd, options)
  return { ...options, output }
}

/** `search_docs`: the best sections of the bundled docs for a query. */
export function getDocs(query: string): { results: DocHit[] } {
  return { results: searchDocs(query, DOC_RESULTS) }
}

/** One model of the app MCP's preview: what its tools are named from and what they cover. */
export interface AppMcpPreviewModel {
  model: string
  toolPrefix: string
  operations: string[]
  fields: string[]
}

export interface AppMcpPreview {
  /** Whether `supatype.config.ts` turns the app MCP on. The tools are listed either way. */
  enabled: boolean
  name?: string
  instructions?: string
  models: AppMcpPreviewModel[]
  toolCount: number
  /** The most bytes of JSON any app MCP tool answers with; `_list` drops records from the end to fit. */
  maxOutputBytes: number
  tools: AppMcpTool[]
  warnings: string[]
}

/** The config as if `mcp.app.enabled` were true, so the tools a project would serve can be listed before it is. */
function withAppMcpOn(config: SupatypeProjectConfig): SupatypeProjectConfig {
  return { ...config, mcp: { ...config.mcp, app: { ...config.mcp?.app, enabled: true } } }
}

/**
 * `preview_app_mcp`: the tool list the app MCP would serve for the schema in `cwd`, built as a push
 * builds it, so a coding agent can check what the app's users' agents will see before pushing. A
 * schema whose `mcp` block push would refuse is refused here, with the same message.
 */
export function previewAppMcp(cwd: string): AppMcpPreview {
  const config = loadConfig(cwd)
  const app = manifestMcpApp(pushAst(cwd, config), withAppMcpOn(config))
  if (!isAppMcpOn(app)) throw new Error("The app MCP preview could not be built.")
  const enabled = config.mcp?.app?.enabled === true
  const tools = appMcpTools(app)
  return {
    enabled,
    ...(app.name !== undefined && { name: app.name }),
    ...(app.instructions !== undefined && { instructions: app.instructions }),
    models: app.models.map((model) => ({
      model: model.model,
      toolPrefix: model.tool_prefix,
      operations: model.operations,
      fields: model.fields.map((field) => field.name),
    })),
    toolCount: tools.length,
    maxOutputBytes: APP_MCP_MAX_OUTPUT_BYTES,
    tools,
    warnings: [
      ...(enabled ? [] : ["mcp.app.enabled is not true in supatype.config.ts, so a push will not serve these tools until you turn it on."]),
      ...appMcpPushReport(app, undefined).warnings,
    ],
  }
}
