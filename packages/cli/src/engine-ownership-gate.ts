/**
 * What the engine (or the server in front of it) says it supports, checked before the CLI sends an
 * ownership flag.
 *
 * An older engine binary answers an unknown flag with a usage error that names nothing about the
 * project, and an older engine server, or a control plane that does not forward the field, ignores
 * it: a consent the person gave would be silently dropped, or an adopt of nothing would adopt
 * everything. So the CLI asks first and refuses, naming the flag, rather than send it and degrade.
 *
 * - A linked (cloud or self-host) target answers `GET <schema base>/capabilities`. No route (404)
 *   means a server from before this check, which supports none of them. A project the server does
 *   not know is said as that, never as a server to update.
 * - The engine binary answers `supatype-engine capabilities`. One from before the subcommand is
 *   judged by its version: the ledger's first release had the flags listed in
 *   `LEGACY_OWNERSHIP_FEATURES`, and nothing older had any. An engine that answers neither never
 *   ran (an image Docker could not pull, a binary that is not there), which is an error, not an
 *   engine that supports nothing.
 *
 * Only an answer is remembered: a failed probe is asked again. A binary's answer is keyed on the
 * file (path, size, modified time) and a docker engine's on its image ID, so an engine swapped
 * under a long `dev` session is noticed at once and nothing else is asked twice. A server's answer
 * has nothing like that to key on, so it is trusted for `CAPABILITIES_TTL_MS`.
 *
 * Always the binary that will run (an override, a cached release offline), never the CDN's latest.
 */
import { spawnSync } from "node:child_process"
import { statSync } from "node:fs"
import { capabilitiesCache, isJsonObject, rememberCapabilitiesSync, type CapabilitiesCache } from "@supatype/shared"
import { astModels, objectAt } from "@supatype/schema-extract/ast-read"
import { engineBinPath } from "./engine-client.js"
import { assertReportedEngineVersion, compareVersions, ENGINE_MIN_FOR_CLI } from "./engine-floor.js"
import { MCP_SQL_TOOLS_ENGINE_REFUSAL, MCP_SQL_TOOLS_SERVER_REFUSAL, mcpSqlToolsNeed } from "@supatype/schema-extract/mcp-sql-tools"
import type { EngineMcpToolAst } from "@supatype/schema-extract/schema-ast-v2"

/** Every feature this CLI may need, as the engine's `capabilities` names them. */
export const OWNERSHIP_FEATURES = [
  "adopt_keys",
  "adopt_none",
  "release",
  "reclaim",
  "rebaseline",
  "accept_access_drift",
  // A rebaseline told which drifted objects its preview showed, refusing if the drift has moved.
  "rebaseline_keys",
  "overwrite_drift",
  "engine_busy",
  // Not an ownership flag: a field's `identity` / `generated` (identity-contract). An engine without
  // it ignores both and makes a plain column, so a schema declaring either is refused instead.
  "identity_columns",
  // Not an ownership flag either: a push whose data migrations fire after-hooks (`push --run-hooks`).
  // An engine without it would reject the flag as an unknown argument.
  "run_hooks",
  // A schema's `Channel<>` declarations and `realtime.channels`. An engine without it drops both and
  // pushes the rest, so declared channels would have no access function and nothing would enforce them.
  "private_channels",
  // Not an ownership flag: a control plane that serves the remote seed routes. This is
  // REMOTE_SEED_FEATURE from @supatype/types, a dev dependency of this package, so named by value.
  "seed",
  // A server's own: `POST /schema/migrate`, the SQL of a push written and applied to nothing. A linked
  // target without it answers `push --dry-run` and `diff --sql` with a 404, so it is asked first.
  "migrate_sql",
  // A schema's `mcp_tools`: SQL tools the engine turns into `supatype_mcp` functions. An engine
  // without it ignores the key, so the tool would be in the manifest with no function behind it.
  "mcp_sql_tools",
  // A schema's `Queue<>` declarations. An engine without it drops `queues` and pushes the rest, so
  // every send would fail on a schema that is not there.
  "queues",
  // A schema's `emails`. An engine without it ignores the key, so the `email` schema the server keeps
  // designs in would never be made.
  "emails",
] as const

export type OwnershipFeature = (typeof OWNERSHIP_FEATURES)[number]

/** A feature about to be used, and the flag a person would know it by. */
export interface FeatureNeed {
  feature: OwnershipFeature
  flag: string
}

/** What an engine or a server says it supports; `source` names it in a refusal. */
export interface Capabilities {
  features: ReadonlySet<string>
  source: "server" | "engine"
  /** The engine's version as it reported it, when it did (`capabilities`, `--version`). */
  version?: string
}

/**
 * What sending `keys` to adopt needs: only those conflicts (`adopt_keys`), or for an empty list
 * none of them (`adopt_none`), which an engine without it would read as every conflict.
 */
export function adoptKeysNeed(keys: readonly string[]): FeatureNeed {
  return keys.length === 0 ? { feature: "adopt_none", flag: "--adopt-none" } : { feature: "adopt_keys", flag: "--key" }
}

/** What an adopt request needs from the engine, from the fields it is about to send. */
export function adoptNeeds(opts: {
  keys?: readonly string[] | undefined
  release?: readonly string[] | undefined
  reclaim?: readonly string[] | undefined
}): FeatureNeed[] {
  const needs: FeatureNeed[] = []
  if ((opts.release ?? []).length > 0) needs.push({ feature: "release", flag: "--release" })
  if ((opts.reclaim ?? []).length > 0) needs.push({ feature: "reclaim", flag: "--reclaim" })
  if (opts.keys !== undefined) needs.push(adoptKeysNeed(opts.keys))
  return needs
}

/** What putting back access changed outside Supatype needs (`--overwrite-drift`, or a yes to it). */
export const OVERWRITE_DRIFT_NEED: FeatureNeed = { feature: "overwrite_drift", flag: "--overwrite-drift" }

/** What firing after-hooks for a push's own data migrations needs (`push --run-hooks`). */
export const RUN_HOOKS_NEED: FeatureNeed = { feature: "run_hooks", flag: "--run-hooks" }

/** What printing the SQL of a push from a linked server needs (`push --dry-run`, `diff --sql`). */
export const MIGRATE_SQL_NEED: FeatureNeed = {
  feature: "migrate_sql",
  flag: "printing the SQL of a push (push --dry-run, diff --sql)",
}

/**
 * What a rebaseline needs to record only the drift its preview showed. An engine or server without
 * it records whatever drift there is when it runs, including drift that appeared after the person
 * looked (C04), so the CLI refuses rather than send a rebaseline unkeyed.
 */
export const REBASELINE_KEYS_NEED: FeatureNeed = {
  feature: "rebaseline_keys",
  flag: "--rebaseline (recording only the drift the preview showed)",
}

/**
 * What sending `ast` needs for its identity and generated columns, which an engine or server
 * without `identity_columns` would drop: none when it declares neither.
 */
export function identityColumnsNeed(ast: unknown): FeatureNeed[] {
  const fields: string[] = []
  for (const model of astModels(ast)) {
    for (const [name, field] of Object.entries(objectAt(model, "fields") ?? {})) {
      if (!isJsonObject(field)) continue
      if (field["identity"] !== undefined || field["generated"] !== undefined) fields.push(`${String(model["name"])}.${name}`)
    }
  }
  if (fields.length === 0) return []
  return [{ feature: "identity_columns", flag: `identity and generated columns (${fields.join(", ")})` }]
}

/**
 * What sending `ast` needs for its realtime channels: none when it declares no channel and states no
 * mode. Asked of the engine's capabilities rather than its version, so it holds whatever the version
 * floor says (`ENGINE_MIN_FOR_CHANNELS`).
 */
export function privateChannelsNeed(ast: unknown): FeatureNeed[] {
  const named = isJsonObject(ast) && Array.isArray(ast["channels"])
    ? ast["channels"].map((channel) => (isJsonObject(channel) ? String(channel["name"]) : "?"))
    : []
  const declared = [...named, ...(isJsonObject(ast) && ast["realtime"] !== undefined ? ["realtime.channels"] : [])]
  if (declared.length === 0) return []
  return [{ feature: "private_channels", flag: `realtime channels (${declared.join(", ")})` }]
}

/** What sending `ast` needs for its queues: none when it declares no queue. */
export function queuesNeed(ast: unknown): FeatureNeed[] {
  if (!isJsonObject(ast) || !Array.isArray(ast["queues"]) || ast["queues"].length === 0) return []
  const named = ast["queues"].map((queue) => (isJsonObject(queue) ? String(queue["name"]) : "?"))
  return [{ feature: "queues", flag: `queues (${named.join(", ")})` }]
}

/** What sending `ast` needs for its emails: none when it declares no email. */
export function emailsNeed(ast: unknown): FeatureNeed[] {
  if (!isJsonObject(ast) || !Array.isArray(ast["emails"]) || ast["emails"].length === 0) return []
  return [{ feature: "emails", flag: `emails (${ast["emails"].map(String).join(", ")})` }]
}

/** The `mcp_tools` of an AST, as far as the gate needs them: their names. */
function sqlToolsOf(ast: Record<string, unknown>): EngineMcpToolAst[] | undefined {
  const tools = ast["mcp_tools"]
  if (!Array.isArray(tools)) return undefined
  return tools.flatMap((tool) => (isJsonObject(tool) ? [{ name: String(tool["name"]), args: [], sql: "" }] : []))
}

/** Everything in a schema that an engine without the matching capability would drop in silence. */
export function schemaFeatureNeeds(ast: unknown): FeatureNeed[] {
  return [
    ...identityColumnsNeed(ast),
    ...privateChannelsNeed(ast),
    ...queuesNeed(ast),
    ...emailsNeed(ast),
    ...mcpSqlToolsNeed(isJsonObject(ast) ? sqlToolsOf(ast) : undefined),
  ]
}

/** First engine release with the ownership ledger's flags (schema-engine v0.7.0). */
export const ENGINE_MIN_FOR_OWNERSHIP = "0.7.0"

/**
 * What an engine binary from before `capabilities` supports when it is at least
 * `ENGINE_MIN_FOR_OWNERSHIP`. `adopt_none` and `accept_access_drift` came with `capabilities`.
 */
export const LEGACY_OWNERSHIP_FEATURES: readonly OwnershipFeature[] = [
  "adopt_keys",
  "release",
  "reclaim",
  "rebaseline",
  "overwrite_drift",
]

/** A flag the engine or server cannot honour. Thrown before anything is sent. */
export class OwnershipUnsupportedError extends Error {
  constructor(
    message: string,
    public readonly need: FeatureNeed,
  ) {
    super(message)
    this.name = "OwnershipUnsupportedError"
  }
}

/** Why `need` cannot be sent to what answered `caps`, or undefined when it can. */
export function capabilityRefusal(need: FeatureNeed, caps: Capabilities): string | undefined {
  if (caps.features.has(need.feature)) return undefined
  if (need.feature === "mcp_sql_tools") return caps.source === "server" ? MCP_SQL_TOOLS_SERVER_REFUSAL : MCP_SQL_TOOLS_ENGINE_REFUSAL
  // A schema, not a flag: what it asks for can also be done by hand.
  const byHand =
    need.feature === "identity_columns"
      ? ", or declare those fields as plain columns and make the change in the database yourself"
      : ""
  return caps.source === "server"
    ? `this server does not support ${need.flag}; update it${byHand}`
    : `this Supatype engine does not support ${need.flag}; update it (\`supatype update\`, or pin versions.engine to a newer release)${byHand}`
}

/** Throw `OwnershipUnsupportedError` for the first need `caps` does not cover. */
export function assertSupported(caps: Capabilities, needs: readonly FeatureNeed[]): void {
  for (const need of needs) {
    const refusal = capabilityRefusal(need, caps)
    if (refusal !== undefined) throw new OwnershipUnsupportedError(refusal, need)
  }
}

/** The features in a `capabilities` answer, or undefined when it is not one. */
export function parseCapabilities(json: unknown): Set<string> | undefined {
  const features = isJsonObject(json) ? json["features"] : undefined
  if (!Array.isArray(features)) return undefined
  return new Set(features.filter((f): f is string => typeof f === "string"))
}

/** What a binary that predates `capabilities` supports, from what `--version` printed. */
export function legacyFeatures(versionOutput: string): Set<string> {
  const version = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)/.exec(versionOutput)?.[1]
  if (version === undefined || compareVersions(version, ENGINE_MIN_FOR_OWNERSHIP) < 0) return new Set()
  return new Set(LEGACY_OWNERSHIP_FEATURES)
}

/** Runs the engine with `args`; its exit, stdout, and what else it printed. */
export type EngineProbe = (args: readonly string[]) => { status: number | null; stdout: string; stderr?: string }

/** The engine could not be asked: it never ran. Its output says why (an image pull, a missing binary). */
export class EngineProbeFailed extends Error {
  override readonly name = "EngineProbeFailed"
}

/**
 * What an engine supports, asking it with `probe`: `capabilities`, else `--version` for one from
 * before the subcommand. Throws {@link EngineProbeFailed} when it answers neither.
 */
export function probeCapabilities(probe: EngineProbe): Capabilities {
  const answered = probe(["capabilities"])
  if (answered.status === 0) {
    const json = firstJson(answered.stdout)
    const features = parseCapabilities(json)
    if (features !== undefined) return { features, source: "engine", ...reportedVersion(json) }
  }
  const version = probe(["--version"])
  if (version.status === 0) {
    return { features: legacyFeatures(version.stdout), source: "engine", version: version.stdout.trim() }
  }
  const said = [version.stderr, answered.stderr].find((s) => s !== undefined && s.trim() !== "")?.trim()
  throw new EngineProbeFailed(`Could not ask the Supatype engine what it supports: ${said ?? "it did not run"}`)
}

/** A capabilities answer's `version`, as a field to spread, when it has one. */
function reportedVersion(json: unknown): { version?: string } {
  const version = isJsonObject(json) ? json["version"] : undefined
  return typeof version === "string" ? { version } : {}
}

/** What to do about an engine the gate refuses for its version (engine-floor.ts). */
const UPDATE_ENGINE = `Run \`supatype update\`, or pin versions.engine to ${ENGINE_MIN_FOR_CLI} or newer in supatype.config.ts.`

/**
 * {@link probeCapabilities}, refusing an engine that reports a version older than this CLI needs
 * (decision D3). The pin and image tag are checked before anything runs; a tag such as `latest`
 * names no version, so the engine that answers is the last word.
 */
export function checkedCapabilities(probe: EngineProbe): Capabilities {
  const caps = probeCapabilities(probe)
  assertReportedEngineVersion(caps.version, "the engine that answered", UPDATE_ENGINE)
  return caps
}

/** A server's `capabilities` answer, refused when it names an engine older than this CLI needs. */
export function serverAnswerCapabilities(answer: unknown): Capabilities {
  const caps: Capabilities = { features: parseCapabilities(answer) ?? new Set(), source: "server", ...reportedVersion(answer) }
  assertReportedEngineVersion(caps.version, "the server's engine", "Update the server, or push with a CLI that matches it.")
  return caps
}

/** The first JSON value in `text`, which may follow log lines. */
function firstJson(text: string): unknown {
  const start = text.indexOf("{")
  if (start === -1) return undefined
  try {
    return JSON.parse(text.slice(start))
  } catch {
    return undefined
  }
}

const binaryCache: CapabilitiesCache<Capabilities> = capabilitiesCache()

/** The binary as a cache key: a new file at the same path (an update, a rebuild) is a new key. */
function binaryKey(bin: string): string {
  try {
    const { size, mtimeMs } = statSync(bin)
    return `${bin}\0${size}\0${mtimeMs}`
  } catch {
    // Not there: the probe says so, and nothing is remembered.
    return bin
  }
}

/** What the engine binary at `bin` supports. */
export function binaryCapabilities(bin: string): Capabilities {
  return rememberCapabilitiesSync(binaryCache, binaryKey(bin), () =>
    checkedCapabilities((args) => {
      const run = spawnSync(bin, [...args], { encoding: "utf8" })
      return { status: run.status, stdout: run.stdout ?? "", stderr: run.error?.message ?? run.stderr ?? "" }
    }),
  )
}

/** What the engine this project runs locally supports: the binary `engineRequest` will spawn. */
export async function engineCapabilities(): Promise<Capabilities> {
  return binaryCapabilities(await engineBinPath())
}

/** Refuse, before anything is sent, a need the local engine binary does not support. */
export async function requireEngineFeatures(needs: readonly FeatureNeed[]): Promise<void> {
  if (needs.length === 0) return
  assertSupported(await engineCapabilities(), needs)
}
