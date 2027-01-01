/**
 * The files function code must not read, for `deno run --deny-read`.
 *
 * The self-host stack mounts the whole project, so that functions can import from anywhere in it.
 * The project also holds its env files, the credentials the CLI writes under `.supatype/`, the
 * per-function env files and the service-role key file, and this lists those, and the system's own
 * files in {@link SYSTEM_PATHS}. entrypoint.sh, `supatype dev` and `supatype functions serve` run
 * it before the worker starts and pass what it prints to Deno. The launcher supplies the denied
 * per-function values to the worker in a startup snapshot.
 *
 * Deno denies by path, so a file replaced by rename stays denied, but it does not resolve links.
 * A link in the project that leads to one of these files is therefore listed too.
 *
 * It keeps an honest function, and what reaches a file through one, away from secrets. It does not
 * hold code that sets out to read them. What it cannot cover:
 *
 * - A file or link made after the worker started under a name not listed here.
 * - Another spelling of a name on a filesystem that ignores case (Docker Desktop on macOS, Windows).
 * - On Windows, native dev only: another name for the same file, such as `.env::$DATA` or
 *   `\\.\C:\project\.env`. Windows has too many of these to list (short names, volume and device
 *   paths).
 * - A path that goes through a link to a directory and back up, written in an import with encoded
 *   slashes (`file:///project/apps/web/node_modules/ui%2f..%2f..%2f.env`, where `ui` links to
 *   packages/ui). Deno checks the path with `..` taken as text, and the system opens it by following
 *   the link. Workspaces and pnpm make such links. The image keeps none of its own that lead to
 *   /proc (Dockerfile, entrypoint.sh), and Supatype Cloud mounts no project and allows function code
 *   only the directories it names.
 */

import { runtime, type RuntimeDirEntry } from "./runtime.ts"
import { isFunctionDotenvFile, isFunctionManagedFile, managedEnvDir } from "./secret-env.ts"

/**
 * On Linux, /proc shows every process's first environment, which holds the worker's secrets however
 * soon the worker deletes them, and the whole filesystem under another name. /sys is full of links
 * to directories, which lead back to /proc (see above), and has nothing for a function.
 */
const SYSTEM_PATHS: readonly string[] = runtime.os === "linux" ? ["/proc", "/sys"] : []

/** How many files or directories are looked at together: a large project has more than may be open at once. */
const AT_ONCE = 64

/** Env files that may appear after the start, so they are listed whether or not they exist yet. */
const ENV_NAMES = ["", ".local", ".development", ".staging", ".production", ".test"].flatMap((stage) =>
  stage === "" || stage === ".local" ? [`.env${stage}`] : [`.env${stage}`, `.env${stage}.local`]
)

/** What the CLI writes under `.supatype/` that holds a credential. A directory covers all it holds. */
const STATE_NAMES = [
  "service-role-key",
  "link.json",
  "cloud.json",
  "branch.json",
  "environment.json",
  "self-host",
  "ci-logs",
  "kafka/ca.key",
  "kafka/server.key",
]

/** Names under `.supatype/` that carry a token, listed as they are found. */
const STATE_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  ["", /^functions-serve-key-/],
  ["kafka", /\.key$/],
]

async function names(dir: string): Promise<RuntimeDirEntry[]> {
  try {
    return await Array.fromAsync(runtime.fs.readDir(dir))
  } catch (err) {
    if (runtime.fs.isNotFound(err) || runtime.fs.isNotADirectory(err)) return []
    throw err
  }
}

/** The env files and credentials of the project at `root`. */
async function secretPaths(root: string): Promise<string[]> {
  const envFiles = (await names(root)).map((e) => e.name).filter((n) => n.toLowerCase().startsWith(".env"))
  const state = `${root}/.supatype`
  const found = await Promise.all(
    STATE_PATTERNS.map(async ([sub, pattern]) => {
      const dir = sub === "" ? state : `${state}/${sub}`
      return (await names(dir)).filter((e) => pattern.test(e.name)).map((e) => `${dir}/${e.name}`)
    }),
  )
  return [
    ...[...ENV_NAMES, ...envFiles].map((name) => `${root}/${name}`),
    ...STATE_NAMES.map((name) => `${state}/${name}`),
    ...found.flat(),
  ]
}

/** A directory still to be looked into: `packageDepth` is how far below a `node_modules` it is, null outside one. */
interface Folder {
  path: string
  packageDepth: number | null
}

/** The folder to look into for `entry` of `folder`, if any. */
function folderFor(folder: Folder, entry: RuntimeDirEntry): Folder | undefined {
  const path = `${folder.path}/${entry.name}`
  if (!entry.isDirectory || entry.name === ".git") return undefined
  if (entry.name === "node_modules") return { path, packageDepth: 0 }
  if (folder.packageDepth === null) return { path, packageDepth: null }
  return folder.packageDepth === 0 && entry.name.startsWith("@") ? { path, packageDepth: 1 } : undefined
}

/**
 * Every link under `root`. Links are not followed, `.git` is skipped, and `node_modules` is looked
 * into only as far as the packages it names, which is where a workspace links the project itself.
 */
async function links(root: string): Promise<string[]> {
  const found: string[] = []
  const waiting: Folder[] = [{ path: root, packageDepth: null }]
  while (waiting.length > 0) {
    const folders = waiting.splice(-AT_ONCE)
    const listed = await Promise.all(folders.map((folder) => names(folder.path)))
    for (const [i, folder] of folders.entries()) {
      for (const entry of listed[i]!) {
        if (entry.isSymlink) found.push(`${folder.path}/${entry.name}`)
        const next = folderFor(folder, entry)
        if (next !== undefined) waiting.push(next)
      }
    }
  }
  return found
}

/** `path` in the form two of them are compared in. */
const comparable = (path: string): string => path.replaceAll("\\", "/").replace(/\/+$/, "")

/** Whether one path is the other or holds it. */
function overlaps(a: string, b: string): boolean {
  const [x, y] = [`${comparable(a)}/`, `${comparable(b)}/`]
  return x.startsWith(y) || y.startsWith(x)
}

/** Whether following `link` can reach a secret. One that leads nowhere yet is taken to. */
async function leadsToSecret(link: string, secrets: readonly string[]): Promise<boolean> {
  try {
    const target = await runtime.fs.realPath(link)
    return secrets.some((secret) => overlaps(target, secret))
  } catch {
    return true
  }
}

/** Those of `found` that {@link leadsToSecret}. */
async function linksToSecrets(found: readonly string[], secrets: readonly string[]): Promise<string[]> {
  const leading: string[] = []
  for (let i = 0; i < found.length; i += AT_ONCE) {
    const some = found.slice(i, i + AT_ONCE)
    const leads = await Promise.all(some.map((link) => leadsToSecret(link, secrets)))
    leading.push(...some.filter((_, n) => leads[n]))
  }
  return leading
}

/** A function's route name for an entry of a functions or hooks root. */
function routeNameOf(entry: string): string | undefined {
  if (entry.startsWith(".") || entry.startsWith("_")) return undefined
  return entry.endsWith(".ts") && !entry.endsWith(".d.ts") ? entry.slice(0, -3) : entry
}

/**
 * The per-function env files and the service-role key file, whether or not the project root is
 * mounted whole. `fn.<name>.json` paths are generated for every function name too, and
 * `.env.<name>.local` paths when the functions root already has one, so a file created while the
 * worker runs is still denied by path.
 */
export async function perFunctionSecretPaths(env: (name: string) => string | undefined): Promise<string[]> {
  const out = new Set<string>()
  const routeNames = new Set<string>()
  const rootList = [
    (env("SUPATYPE_FUNCTIONS_ROOT") ?? env("SUPATYPE_DENO_FUNCTIONS_DIR") ?? "").trim(),
    (env("SUPATYPE_HOOKS_ROOT") ?? "").trim(),
  ].map((root) => root.replace(/[\\/]+$/, ""))
  for (const root of new Set(rootList.filter((root) => root !== ""))) {
    const entries = await names(root)
    const hasPerFunctionEnv = entries.some((entry) => isFunctionDotenvFile(entry.name))
    const rootRoutes: string[] = []
    for (const entry of entries) {
      const name = entry.name
      if (isFunctionDotenvFile(name)) out.add(`${root}/${name}`)
      const route = routeNameOf(name)
      if (route === undefined) continue
      routeNames.add(route)
      rootRoutes.push(route)
    }
    // Denying a file inside the functions root also denies reading that directory in Deno, so only
    // add paths for files that do not exist yet once the root already has one. Otherwise adding a
    // function while the worker runs could no longer list its functions.
    if (hasPerFunctionEnv) {
      for (const route of rootRoutes) out.add(`${root}/.env.${route}.local`)
    }
  }
  const managedDir = managedEnvDir((env("SUPATYPE_FUNCTION_ENV_FILE") ?? "").trim())
  if (managedDir !== "") {
    for (const entry of await names(managedDir)) {
      if (isFunctionManagedFile(entry.name)) out.add(`${managedDir}/${entry.name}`)
    }
    for (const route of routeNames) out.add(`${managedDir}/fn.${route}.json`)
  }
  const keyFile = (env("SUPATYPE_SERVICE_ROLE_KEY_FILE") ?? "").trim()
  if (keyFile !== "") out.add(keyFile)
  return [...out]
}

/**
 * The paths to deny: the system's, and those in the project at `root`, "" for none mounted, without
 * the ones the worker itself is told to read.
 */
export async function deniedPaths(root: string, keep: readonly string[], extra: readonly string[] = []): Promise<string[]> {
  const kept = new Set(keep.map(comparable))
  const secrets = [...SYSTEM_PATHS, ...extra].filter((path) => !kept.has(comparable(path)))
  if (root === "") return [...new Set(secrets)]
  const project = comparable(await runtime.fs.realPath(root))
  const all = [...secrets, ...(await secretPaths(project)).filter((path) => !kept.has(path))]
  return [...new Set([...all, ...(await linksToSecrets(await links(project), all))])]
}

/** The files the worker's environment names for it to read, which are not to be denied. */
function workerReads(env: (name: string) => string | undefined): string[] {
  // The same roots, in the same order, as main.ts takes the shared env file from.
  const functions = (env("SUPATYPE_FUNCTIONS_ROOT") ?? env("SUPATYPE_DENO_FUNCTIONS_DIR") ?? "").trim()
  const root = functions || (env("SUPATYPE_HOOKS_ROOT") ?? "").trim()
  return [
    env("SUPATYPE_FUNCTION_ENV_FILE"),
    env("SUPATYPE_SHARED_ENV_FILE") ?? (root === "" ? undefined : `${root.replace(/\/$/, "")}/.env.local`),
  ].filter((path): path is string => path !== undefined && path !== "")
}

/** The value of `--deny-read`: a comma separated list, in which a comma within a path is doubled. */
export const denyList = (paths: readonly string[]): string => paths.map((p) => p.replaceAll(",", ",,")).join(",")

/** The full deny list for `root` and the worker's environment. */
export async function denyListFor(root: string, env: (name: string) => string | undefined): Promise<string> {
  const extra = await perFunctionSecretPaths(env)
  return denyList(await deniedPaths(root, workerReads(env), extra))
}

if (runtime.isMainModule(import.meta.url)) {
  const root = runtime.env.get("SUPATYPE_PROJECT_DIR") ?? ""
  console.log(await denyListFor(root, (name) => runtime.env.get(name)))
}
