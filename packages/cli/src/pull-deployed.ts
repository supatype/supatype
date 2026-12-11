/**
 * `supatype pull --deployed`: bring into this project what the hosted MCP changed in a Cloud
 * environment. It writes the last push's schema sources, the environment's hook handler sources, and
 * every function whose last deploy came from the MCP, where the CLI reads each of them from.
 *
 * Nothing is written until every file is known, and when a file it would write exists with other
 * content the whole pull is refused, listing them (Phase 15.8, decision N2), unless `force`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, relative } from "node:path"
import { FUNCTION_ENTRY_FILE, isArrayOf, isRecordOf, isShape, isString, optional, resolveInside, type Guard } from "@supatype/shared"
import { askOrNull, type AskProject } from "./deployed-ask.js"
import { functionNameProblem } from "./functions-discovery.js"
import { fetchLastPush } from "./mcp-last-push.js"
import { isSchemaSourcesManifest, schemaSourceFiles } from "./schema-sources.js"
import { readTarGz } from "./tar-reader.js"

/** Where the three kinds of file are written: the project root, the hooks folder, the functions folder. */
export interface PullRoots {
  project: string
  hooks: string
  functions: string
}

/** One file the pull would write. `absolute` is where, `source` says which part of the pull it is for. */
export interface PulledFile {
  absolute: string
  content: string
  source: "schema" | "hook" | "function"
}

interface SourceBundle {
  name: string
  source: string
  files?: Record<string, string> | undefined
}

const isBundle: Guard<SourceBundle> = isShape({ name: isString, source: isString, files: optional(isRecordOf(isString)) })
const isHookSources = isShape({ handlers: isArrayOf(isBundle) })
const isFunctionRow = isShape({ name: isString, lastDeployedVia: optional(isString) })
const isSchemaSources = isShape({ schema_sources_base64: isString, schema_sources_manifest: isSchemaSourcesManifest })

/** The files of a bundle under `root/<name>/`: its `files` as given, else its `source` as index.ts. */
function bundleFiles(root: string, bundle: SourceBundle, source: PulledFile["source"]): PulledFile[] {
  const problem = functionNameProblem(bundle.name)
  if (problem !== undefined) throw new Error(problem)
  const files = bundle.files !== undefined && Object.keys(bundle.files).length > 0 ? bundle.files : { [FUNCTION_ENTRY_FILE]: bundle.source }
  const dir = resolveInside(root, bundle.name)
  if (dir === undefined) throw new Error(`"${bundle.name}" is not a name that can be written under ${root}`)
  return Object.entries(files).map(([path, content]) => {
    const absolute = resolveInside(dir, path)
    if (absolute === undefined) throw new Error(`${bundle.name}/${path} would land outside ${dir}`)
    return { absolute, content, source }
  })
}

/** The last push's schema sources, nothing when there is no push or this Cloud cannot give them. */
export async function schemaFilesToPull(ask: AskProject, root: string): Promise<PulledFile[]> {
  const last = await fetchLastPush(ask)
  if (last === null || last.migration === null) return []
  const answer = await askOrNull(ask, `/schema/migrations/${encodeURIComponent(last.migration)}/sources`)
  if (!isSchemaSources(answer)) return []
  const files = schemaSourceFiles(readTarGz(Buffer.from(answer.schema_sources_base64, "base64")), root)
  return [...files].map(([path, data]) => ({ absolute: resolveInside(root, path) ?? path, content: data.toString("utf8"), source: "schema" }))
}

/** The environment's hook handlers, as `GET /hooks/sources` lists them. */
export async function hookFilesToPull(ask: AskProject, hooksDir: string): Promise<PulledFile[]> {
  const answer = await askOrNull(ask, "/hooks/sources")
  if (!isHookSources(answer)) return []
  return answer.handlers.flatMap((handler) => bundleFiles(hooksDir, handler, "hook"))
}

/** Every function whose last deploy came from the MCP, at its live version. */
export async function functionFilesToPull(ask: AskProject, functionsDir: string): Promise<PulledFile[]> {
  const rows = await ask("/functions")
  if (!isArrayOf(isFunctionRow)(rows)) throw new Error("Unexpected answer from /functions")
  const names = rows.filter((row) => row.lastDeployedVia === "mcp").map((row) => row.name)
  const files: PulledFile[] = []
  for (const name of names) {
    const answer = await ask(`/functions/${encodeURIComponent(name)}/source?version=live`)
    if (!isBundle(answer)) throw new Error(`Unexpected answer from the source of function ${name}`)
    files.push(...bundleFiles(functionsDir, answer, "function"))
  }
  return files
}

/** Everything the pull would write, in schema, hooks, functions order. */
export async function filesToPull(ask: AskProject, roots: PullRoots): Promise<PulledFile[]> {
  const schema = await schemaFilesToPull(ask, roots.project)
  const hooks = await hookFilesToPull(ask, roots.hooks)
  const functions = await functionFilesToPull(ask, roots.functions)
  return [...schema, ...hooks, ...functions]
}

/** The files that exist and hold something else than the pull would write. */
export function filesThatDiffer(files: readonly PulledFile[]): PulledFile[] {
  return files.filter((file) => existsSync(file.absolute) && !holdsContent(file))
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
  const list = differ.map((file) => `  ${relative(cwd, file.absolute) || file.absolute}`).join("\n")
  return `These files here differ from what the hosted MCP deployed, and the pull would overwrite them:\n${list}\nNothing was written. Commit or move your changes, or run \`supatype pull --deployed --force\` to overwrite them.`
}

