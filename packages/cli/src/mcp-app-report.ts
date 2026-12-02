/**
 * What `supatype push` and `supatype diff` say about the app MCP.
 *
 * Push prints one line, `App MCP: on at <url>/mcp/v1, 2 models, 6 tools` or `App MCP: off`, and warns
 * above 40 tools and when it is on with no model to serve. Diff lists exposure changes as a section
 * of their own, and a newly exposed write or delete is a warning line, as a widened access rule is.
 *
 * What changed is read against the manifest the last push wrote in this folder (`mcp_app`): the
 * engine's own diff knows nothing of `mcp`, which it drops with the other platform keys.
 */
import { join } from "node:path"
import { APP_MCP_TOOL_WARNING_THRESHOLD, appMcpTools, isMcpAppMap, type ManifestMcpApp, type ManifestMcpModel, type ManifestMcpTool, type McpAppMap } from "@supatype/shared"
import { existsSync } from "node:fs"
import { readJsonObjectFile } from "./json-file.js"
import { info, plain, warn } from "./ui/messages.js"

/** The line push prints and the warnings under it. */
export interface AppMcpPushReport {
  line: string
  warnings: string[]
}

type Operation = ManifestMcpModel["operations"][number]

/** The operations that change data: a newly exposed one is something to look at before pushing. */
const WRITES: readonly Operation[] = ["create", "update", "delete", "publish"]

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`

/** An entry that says the app MCP is on, as opposed to the empty map that says off. */
export function isAppMcpOn(map: McpAppMap | undefined): map is ManifestMcpApp {
  return map !== undefined && "enabled" in map && map.enabled
}

/** The warnings under the push line: nothing to serve, or too many tools. */
function pushWarnings(app: ManifestMcpApp, toolCount: number): string[] {
  return [
    ...(app.models.length === 0
      ? ["mcp.app.enabled is true but no model has an `mcp` block, so the app MCP answers with no tools."]
      : []),
    ...(toolCount > APP_MCP_TOOL_WARNING_THRESHOLD
      ? [
          `The app MCP exposes ${toolCount} tools, over ${APP_MCP_TOOL_WARNING_THRESHOLD}. ` +
            "Agents pick the right tool less often as the list grows: expose fewer models or operations.",
        ]
      : []),
  ]
}

/** What the project asks for in `mcp.app.limits`, as `custom limits: 2 per user in flight, 120 per user a minute`. Empty when it sets none. */
function limitsText(app: ManifestMcpApp): string {
  const limits = app.limits
  if (limits === undefined) return ""
  const parts = [
    ...(limits.per_user_in_flight !== undefined ? [`${limits.per_user_in_flight} per user in flight`] : []),
    ...(limits.per_user_per_minute !== undefined ? [`${limits.per_user_per_minute} per user a minute`] : []),
    ...(limits.per_project_in_flight !== undefined ? [`${limits.per_project_in_flight} per project in flight`] : []),
  ]
  return parts.length === 0 ? "" : `, custom limits: ${parts.join(", ")}`
}

/** The push line for an `mcp_app` map, `baseUrl` being the project's API address when it is known. */
export function appMcpPushReport(app: McpAppMap, baseUrl: string | undefined): AppMcpPushReport {
  if (!isAppMcpOn(app)) return { line: "App MCP: off", warnings: [] }
  const tools = appMcpTools(app).length
  const where = baseUrl === undefined ? "" : ` at ${baseUrl.replace(/\/+$/, "")}/mcp/v1`
  return {
    line: `App MCP: on${where}, ${plural(app.models.length, "model")}, ${plural(tools, "tool")}${limitsText(app)}`,
    warnings: pushWarnings(app, tools),
  }
}

/** Says what the app MCP will be after this push: the line, then its warnings. */
export function printAppMcpPush(app: McpAppMap, baseUrl: string | undefined): void {
  const report = appMcpPushReport(app, baseUrl)
  info(report.line)
  for (const warning of report.warnings) warn(warning)
}

/** The manifest the last push wrote here: its `mcp_app`, empty when it has none, undefined when unknown. */
export function readPushedMcpApp(cwd: string): McpAppMap | undefined {
  const path = join(cwd, ".supatype", "manifest.json")
  if (!existsSync(path)) return undefined
  const manifest = readJsonObjectFile(path)
  if (manifest === undefined) return undefined
  const entry = manifest["mcp_app"]
  if (entry === undefined) return {}
  return isMcpAppMap(entry) ? entry : undefined
}

const modelsOf = (map: McpAppMap | undefined): ManifestMcpModel[] => (isAppMcpOn(map) ? map.models : [])

const listed = (names: readonly string[]): string => names.join(", ")

const fieldNames = (model: ManifestMcpModel): string[] => model.fields.map((field) => field.name)

function operationChange(before: ManifestMcpModel, after: ManifestMcpModel): string[] {
  const added = after.operations.filter((operation) => !before.operations.includes(operation)).map((operation) => `+${operation}`)
  const removed = before.operations.filter((operation) => !after.operations.includes(operation)).map((operation) => `-${operation}`)
  const bulk = before.upsert_key === undefined ? (after.upsert_key === undefined ? [] : ["+bulk"]) : after.upsert_key === undefined ? ["-bulk"] : []
  return [...added, ...removed, ...bulk]
}

function fieldChange(before: ManifestMcpModel, after: ManifestMcpModel): string[] {
  const was = fieldNames(before)
  const now = fieldNames(after)
  return [...now.filter((name) => !was.includes(name)).map((name) => `+${name}`), ...was.filter((name) => !now.includes(name)).map((name) => `-${name}`)]
}

/** The lines for one model that is in both states: operations and fields it gained or lost. */
function changedModelLines(before: ManifestMcpModel, after: ManifestMcpModel): string[] {
  const operations = operationChange(before, after)
  const fields = fieldChange(before, after)
  return [
    ...(operations.length > 0 ? [`  ~ ${after.model}: ${listed(operations)}`] : []),
    ...(fields.length > 0 ? [`  ~ ${after.model} fields: ${listed(fields)}`] : []),
  ]
}

function modelLines(before: ManifestMcpModel | undefined, after: ManifestMcpModel | undefined): string[] {
  if (before !== undefined && after !== undefined) return changedModelLines(before, after)
  if (after !== undefined) return [`  + ${after.model}: ${listed(after.operations)}`]
  return before === undefined ? [] : [`  - ${before.model}: no longer exposed`]
}

/** One warning per write or delete a model did not expose before and does now. */
function exposureWarnings(before: ManifestMcpModel | undefined, after: ManifestMcpModel): string[] {
  return after.operations
    .filter((operation) => WRITES.includes(operation) && before?.operations.includes(operation) !== true)
    .map(
      (operation) =>
        `Warning: ${after.model} newly exposes ${operation} over the app MCP, so agents of every signed-in user can ${operation} these records under the access rules.`,
    )
}

const toolsOf = (map: McpAppMap | undefined): ManifestMcpTool[] => (isAppMcpOn(map) ? (map.tools ?? []) : [])

/** What a custom tool does, in the words the exposure section uses. */
const toolKind = (tool: ManifestMcpTool): string => (tool.read_only ? "read-only" : tool.destructive ? "writing, destructive" : "writing")

/** The lines for one custom tool that was added, removed, or changed in what it may do. */
function toolLines(before: ManifestMcpTool | undefined, after: ManifestMcpTool | undefined): string[] {
  if (after !== undefined && before === undefined) return [`  + tool ${after.name}: ${toolKind(after)}`]
  if (before !== undefined && after === undefined) return [`  - tool ${before.name}: no longer exposed`]
  if (before === undefined || after === undefined || toolKind(before) === toolKind(after)) return []
  return [`  ~ tool ${after.name}: ${toolKind(before)} to ${toolKind(after)}`]
}

/** A warning for a custom tool that newly writes: new, or changed from read-only. */
function toolWarnings(before: ManifestMcpTool | undefined, after: ManifestMcpTool): string[] {
  if (after.read_only || before?.read_only === false) return []
  return [
    `Warning: tool ${after.name} newly writes over the app MCP${after.destructive ? " and is destructive" : ""}, so agents of every signed-in user the access rule allows can call it.`,
  ]
}

/** The switch itself, when it went on or off. */
function switchLines(before: McpAppMap | undefined, after: McpAppMap): string[] {
  if (isAppMcpOn(before) === isAppMcpOn(after)) return []
  return [`  App MCP switched ${isAppMcpOn(after) ? "on" : "off"}`]
}

/**
 * The exposure section of a diff: `before` is what the last push wrote (undefined when unknown, so
 * everything reads as new), `after` what this push would write. Empty when nothing changed.
 */
export function formatExposureChanges(before: McpAppMap | undefined, after: McpAppMap): string[] {
  const was = modelsOf(before)
  const now = modelsOf(after)
  const names = [...new Set([...was, ...now].map((model) => model.model))]
  const toolsWas = toolsOf(before)
  const toolsNow = toolsOf(after)
  const toolNames = [...new Set([...toolsWas, ...toolsNow].map((tool) => tool.name))]
  const lines = [
    ...switchLines(before, after),
    ...names.flatMap((name) => modelLines(was.find((m) => m.model === name), now.find((m) => m.model === name))),
    ...toolNames.flatMap((name) => toolLines(toolsWas.find((t) => t.name === name), toolsNow.find((t) => t.name === name))),
  ]
  if (lines.length === 0) return []
  const warnings = [
    ...now.flatMap((model) => exposureWarnings(was.find((m) => m.model === model.model), model)),
    ...toolsNow.flatMap((tool) => toolWarnings(toolsWas.find((t) => t.name === tool.name), tool)),
  ]
  return ["App MCP exposure:", ...lines, ...(warnings.length > 0 ? ["", ...warnings] : [])]
}

/** Print the exposure section of a diff, or nothing when exposure did not change. */
export function printExposureChanges(before: McpAppMap | undefined, after: McpAppMap): void {
  const lines = formatExposureChanges(before, after)
  if (lines.length > 0) plain(`${lines.join("\n")}\n`)
}
