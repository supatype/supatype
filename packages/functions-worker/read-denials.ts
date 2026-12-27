/**
 * The files function code must not read, for `deno run --deny-read`.
 *
 * The self-host stack mounts the whole project, so that functions can import from anywhere in it.
 * The project also holds its env files and the credentials the CLI writes under `.supatype/`, and
 * this lists those. entrypoint.sh, `supatype dev` and `supatype functions serve` run it before the
 * worker starts and pass what it prints to Deno.
 *
 * Deno denies by path, so a file replaced by rename stays denied, but it does not resolve links.
 * A link in the project that leads to one of these files is therefore listed too. What it cannot
 * cover: a file or link made after the worker started under a name not listed here, and another
 * spelling of a name on a filesystem that ignores case (Docker Desktop on macOS and Windows).
 */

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

async function names(dir: string): Promise<Deno.DirEntry[]> {
  try {
    return await Array.fromAsync(Deno.readDir(dir))
  } catch (err) {
    if (err instanceof Deno.errors.NotFound || err instanceof Deno.errors.NotADirectory) return []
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

/**
 * Every link under `dir`. Links are not followed, `.git` is skipped, and `node_modules` is looked
 * into only as far as the packages it names, which is where a workspace links the project itself.
 */
async function links(dir: string, packageDepth: number | null = null): Promise<string[]> {
  const found = await Promise.all((await names(dir)).map((entry) => {
    const path = `${dir}/${entry.name}`
    if (entry.isSymlink) return Promise.resolve([path])
    if (!entry.isDirectory || entry.name === ".git") return Promise.resolve([])
    if (entry.name === "node_modules") return links(path, 0)
    if (packageDepth === null) return links(path)
    return packageDepth === 0 && entry.name.startsWith("@") ? links(path, 1) : Promise.resolve([])
  }))
  return found.flat()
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
    const target = await Deno.realPath(link)
    return secrets.some((secret) => overlaps(target, secret))
  } catch {
    return true
  }
}

/** The paths to deny in the project at `root`, without those the worker itself is told to read. */
export async function deniedPaths(root: string, keep: readonly string[]): Promise<string[]> {
  const project = comparable(await Deno.realPath(root))
  const kept = new Set(keep.map(comparable))
  const secrets = (await secretPaths(project)).filter((path) => !kept.has(path))
  const found = await links(project)
  const leads = await Promise.all(found.map((link) => leadsToSecret(link, secrets)))
  return [...new Set([...secrets, ...found.filter((_, i) => leads[i])])]
}

/** The files the worker's environment names for it to read, which are not to be denied. */
function workerReads(env: (name: string) => string | undefined): string[] {
  // The same roots, in the same order, as main.ts takes the shared env file from.
  const functions = (env("SUPATYPE_FUNCTIONS_ROOT") ?? env("SUPATYPE_DENO_FUNCTIONS_DIR") ?? "").trim()
  const root = functions || (env("SUPATYPE_HOOKS_ROOT") ?? "").trim()
  return [
    env("SUPATYPE_SERVICE_ROLE_KEY_FILE"),
    env("SUPATYPE_FUNCTION_ENV_FILE"),
    env("SUPATYPE_SHARED_ENV_FILE") ?? (root === "" ? undefined : `${root.replace(/\/$/, "")}/.env.local`),
  ].filter((path): path is string => path !== undefined && path !== "")
}

/** The value of `--deny-read`: a comma separated list, in which a comma within a path is doubled. */
export const denyList = (paths: readonly string[]): string => paths.map((p) => p.replaceAll(",", ",,")).join(",")

if (import.meta.main) {
  const root = Deno.env.get("SUPATYPE_PROJECT_DIR") ?? ""
  if (root !== "") console.log(denyList(await deniedPaths(root, workerReads((name) => Deno.env.get(name)))))
}
