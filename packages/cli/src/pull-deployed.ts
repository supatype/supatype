/**
 * `supatype pull --deployed`: bring into this project what an agent changed in a Cloud
 * environment. It writes the last push's schema sources, the environment's hook handler sources, and
 * every function whose last deploy came from an agent, where the CLI reads each of them from.
 *
 * Nothing is written until every file is known, and when a file it would write exists with other
 * content the whole pull is refused, listing them (Phase 15.8, decision N2), unless `force`.
 */
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, relative, resolve } from "node:path"
import { collectSchemaSourcePaths } from "@supatype/schema-extract/type-extractor"
import { isArrayOf, isShape, isString, nullable, optional, pathInside, resolveInside } from "@supatype/shared"
import { askOrNull, type AskProject } from "./deployed-ask.js"
import { agentName, isAgentSource, joinAgentNames } from "./deploy-source.js"
import { settingsFileToPull } from "./deployed-settings.js"
import { functionNameProblem } from "./functions-discovery.js"
import { bundleFileMap, hasDotSegment, hookNameProblem, isBundle, isHookSources, type SourceBundle } from "./hook-sources.js"
import { fetchLastPush } from "./mcp-last-push.js"
import { isSchemaSourcesManifest, schemaSourceFiles } from "./schema-sources.js"
import { readTarGz } from "./tar-reader.js"

/** Where the kinds of file are written: the project root, the schema folder, the hooks folder, the functions folder. */
export interface PullRoots {
  project: string
  /** The folder the project's schema entry lives in: the only place a pulled schema file may land. */
  schema: string
  /** The schema entry file. With the schema folder at the project root, only the files it already imports are pulled. */
  schemaEntry?: string
  hooks: string
  functions: string
  /** The main config file, when it lives somewhere other than the project root. */
  config?: string
}

/** One file the pull would write. `absolute` is where, `source` says which part of the pull it is for. */
export interface PulledFile {
  absolute: string
  content: string
  source: "schema" | "hook" | "function" | "settings"
  /** What the refusal calls the agent that deployed it, when one did. */
  deployedBy?: string
  /** Config settings the local file declares differently, which refuse the pull unless `force`. */
  conflicting?: readonly string[]
}

const isFunctionRow = isShape({ name: isString, lastDeployedVia: optional(nullable(isString)), agent: optional(nullable(isString)) })
const isSchemaSources = isShape({ schema_sources_base64: isString, schema_sources_manifest: isSchemaSourcesManifest })

/** Base names a pull never writes: package manifests and lockfiles, tooling config that runs on load, test files. */
const TOOLING_NAME = /^(package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/i
const CONFIG_NAME = /\.config\.[^.]+$/i
const TOOLING_CONFIG_JSON = /^(ts|js)config\.json$/i
const TEST_NAME = /\.(test|spec)\.[^.]+$/i
const CODE_EXTENSION = /\.(ts|tsx|js|mjs|json)$/

/** Why a pull must not write a file with this base name, or undefined: test files, schema tooling configs, and for hooks and functions package manifests, lockfiles and non-code files. */
function baseNameProblem(path: string, kind: PulledFile["source"]): string | undefined {
  const base = path.split("/").pop() ?? path
  if (TEST_NAME.test(base)) return "is a test file (*.test.* or *.spec.*), which a test runner would pick up"
  if (CONFIG_NAME.test(base) || (kind !== "schema" && TOOLING_CONFIG_JSON.test(base))) return "is a tooling config file (*.config.*, tsconfig.json, jsconfig.json), which tooling runs on load"
  if (kind === "schema") return undefined
  if (TOOLING_NAME.test(base)) return "is a package manifest or lockfile, which a pull never writes"
  if (!CODE_EXTENSION.test(base)) return "is not a .ts, .tsx, .js, .mjs or .json file"
  return undefined
}

/** The files of a bundle under `root/<name>/`: its `files` as given, else its `source` as index.ts. */
function bundleFiles(root: string, bundle: SourceBundle, source: PulledFile["source"]): PulledFile[] {
  const problem = source === "hook" ? hookNameProblem(bundle.name) : functionNameProblem(bundle.name)
  if (problem !== undefined) throw new Error(problem)
  const dir = resolveInside(root, bundle.name)
  if (dir === undefined) throw new Error(`"${bundle.name}" is not a name that can be written under ${root}`)
  return Object.entries(bundleFileMap(bundle)).map(([path, content]) => {
    const absolute = resolveInside(dir, path)
    if (absolute === undefined) throw new Error(`${bundle.name}/${path} would land outside ${dir}`)
    if (hasDotSegment(path)) throw new Error(`${bundle.name}/${path} has a hidden (dot) path segment, which a pull never writes`)
    const problem = baseNameProblem(path, source)
    if (problem !== undefined) throw new Error(`${bundle.name}/${path} ${problem}. Nothing was written.`)
    return { absolute, content, source }
  })
}

/** Where the schema snapshot's files may land, and which of them its manifest lists. */
interface SchemaPullRules {
  listed: ReadonlySet<string>
  schemaDir: string
  root: string
  /** Set when the schema folder is the project root: the only paths a pull may write. */
  localOnly?: ReadonlySet<string>
}

/** Why the pull must not write the snapshot's file `path`, or undefined when it may: listed, in the schema folder, not hidden, .ts or .sql. */
export function schemaPathProblem(path: string, rules: SchemaPullRules): string | undefined {
  if (!rules.listed.has(path)) return "is not listed in the snapshot's manifest"
  const absolute = resolveInside(rules.root, path)
  if (absolute === undefined || !pathInside(rules.schemaDir, absolute)) return "is outside the schema folder"
  if (hasDotSegment(path)) return "has a hidden (dot) path segment"
  if (!/\.(ts|sql)$/.test(path)) return "is not a .ts or .sql file"
  const base = baseNameProblem(path, "schema")
  if (base !== undefined) return base
  if (rules.localOnly !== undefined && !rules.localOnly.has(path)) {
    return "is not imported by the local schema. The schema lives at the project root, so pull only updates files the schema already imports; move the schema into its own folder to pull new files"
  }
  return undefined
}

/** The paths the local schema imports (entry included) when the schema folder is the project root, else undefined. */
function localSchemaPaths(root: string, schemaDir: string, entry: string | undefined): ReadonlySet<string> | undefined {
  if (resolve(schemaDir) !== resolve(root)) return undefined
  if (entry === undefined || !existsSync(entry)) return new Set()
  return new Set(collectSchemaSourcePaths(entry, root).files.map((file) => file.relativePath))
}

/** Throws, naming the first path that breaks a rule: one such file refuses the whole pull before anything is written. */
function assertSchemaPaths(paths: Iterable<string>, rules: SchemaPullRules): void {
  for (const path of paths) {
    const problem = schemaPathProblem(path, rules)
    if (problem !== undefined) throw new Error(`The deployed schema snapshot has a file "${path}" that ${problem}. Nothing was written.`)
  }
}

/** Throws, naming the first file whose contents do not hash to the manifest's sha256 (an entry without a real 64-hex hash is not checked). */
function assertSchemaHashes(files: ReadonlyMap<string, Buffer>, listed: ReadonlyArray<{ path: string; sha256: string }>): void {
  for (const entry of listed) {
    const data = files.get(entry.path)
    if (data === undefined || !/^[0-9a-f]{64}$/i.test(entry.sha256)) continue
    if (createHash("sha256").update(data).digest("hex") !== entry.sha256.toLowerCase()) {
      throw new Error(`The deployed schema snapshot has a file "${entry.path}" whose contents do not match its manifest sha256. Nothing was written.`)
    }
  }
}

/** The mark for what `source` deployed: the agent's name, or nothing when it was not an agent. */
function deployer(source: string | null | undefined, agent: string | null | undefined): Pick<PulledFile, "deployedBy"> {
  return isAgentSource(source) ? { deployedBy: agentName(source, agent) } : {}
}

/** The last push's schema sources, nothing when there is no push or this Cloud cannot give them. */
export async function schemaFilesToPull(ask: AskProject, root: string, schemaDir: string, schemaEntry?: string): Promise<PulledFile[]> {
  const last = await fetchLastPush(ask)
  if (last === null || last.migration === null) return []
  const answer = await askOrNull(ask, `/schema/migrations/${encodeURIComponent(last.migration)}/sources`)
  if (!isSchemaSources(answer)) return []
  const files = schemaSourceFiles(readTarGz(Buffer.from(answer.schema_sources_base64, "base64")), root)
  const listed = new Set(answer.schema_sources_manifest.files.map((file) => file.path))
  const localOnly = localSchemaPaths(root, schemaDir, schemaEntry)
  assertSchemaPaths(files.keys(), { listed, schemaDir, root, ...(localOnly !== undefined && { localOnly }) })
  assertSchemaHashes(files, answer.schema_sources_manifest.files)
  const by = deployer(last.via, last.agent)
  return [...files].map(([path, data]) => ({ absolute: resolveInside(root, path) ?? path, content: data.toString("utf8"), source: "schema", ...by }))
}

/** The environment's hook handlers, as `GET /hooks/sources` lists them. */
export async function hookFilesToPull(ask: AskProject, hooksDir: string): Promise<PulledFile[]> {
  const answer = await askOrNull(ask, "/hooks/sources")
  if (!isHookSources(answer)) return []
  return answer.handlers.flatMap((handler) => bundleFiles(hooksDir, handler, "hook"))
}

/** Every function whose last deploy came from an agent, at its live version. */
export async function functionFilesToPull(ask: AskProject, functionsDir: string): Promise<PulledFile[]> {
  const rows = await ask("/functions")
  if (!isArrayOf(isFunctionRow)(rows)) throw new Error("Unexpected answer from /functions")
  const files: PulledFile[] = []
  for (const { name, lastDeployedVia, agent } of rows.filter((row) => isAgentSource(row.lastDeployedVia))) {
    const answer = await ask(`/functions/${encodeURIComponent(name)}/source?version=live`)
    if (!isBundle(answer)) throw new Error(`Unexpected answer from the source of function ${name}`)
    const by = deployer(lastDeployedVia, agent)
    files.push(...bundleFiles(functionsDir, answer, "function").map((file) => ({ ...file, ...by })))
  }
  return files
}

/** Everything the pull would write, in schema, hooks, functions, settings order. */
export async function filesToPull(ask: AskProject, roots: PullRoots): Promise<PulledFile[]> {
  const schema = await schemaFilesToPull(ask, roots.project, roots.schema, roots.schemaEntry)
  const hooks = await hookFilesToPull(ask, roots.hooks)
  const functions = await functionFilesToPull(ask, roots.functions)
  const configPath = roots.config ?? resolve(roots.project, "supatype.config.ts")
  const settings = await settingsFileToPull(ask, configPath)
  // Hooks and settings name no source of their own, so they take the last push's.
  const deployedBy = schema[0]?.deployedBy
  const fromPush = (file: PulledFile): PulledFile => ({ ...file, ...(deployedBy !== undefined && { deployedBy }) })
  return [...schema, ...hooks.map(fromPush), ...functions, ...(settings === undefined ? [] : [fromPush(settings)])]
}

/** The files that exist and hold something else than the pull would write. */
export function filesThatDiffer(files: readonly PulledFile[]): PulledFile[] {
  return files.filter((file) => {
    if (file.source === "settings") return (file.conflicting?.length ?? 0) > 0
    return existsSync(file.absolute) && !holdsContent(file)
  })
}

/** True when the file on disk is there and already holds what the pull would write. */
function holdsContent(file: PulledFile): boolean {
  return existsSync(file.absolute) && readFileSync(file.absolute, "utf8") === file.content
}

/** Writes `files`, making folders, and returns those that were new or changed. */
export function writePulled(files: readonly PulledFile[]): PulledFile[] {
  const written: PulledFile[] = []
  for (const file of files) {
    if (holdsContent(file)) continue
    mkdirSync(dirname(file.absolute), { recursive: true })
    writeFileSync(file.absolute, file.content, "utf8")
    written.push(file)
  }
  return written
}

/** What the pull says when it stops over local changes. */
export function differingMessage(differ: readonly PulledFile[], cwd: string): string {
  const list = differ
    .map((file) => {
      const path = relative(cwd, file.absolute) || file.absolute
      const keys = file.conflicting === undefined || file.conflicting.length === 0 ? "" : ` (${file.conflicting.join(", ")})`
      return `  ${path}${keys}`
    })
    .join("\n")
  const by = joinAgentNames(differ.flatMap((file) => file.deployedBy ?? [])) || "the hosted MCP"
  return `These files here differ from what ${by} deployed, and the pull would overwrite them:\n${list}\nNothing was written. Commit or move your changes, or run \`supatype pull --deployed --force\` to overwrite them.`
}

