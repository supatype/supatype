/**
 * The files a deploy sends for a function or a hook kept as a directory: exactly those the worker
 * loads, the rule a self-hosted control plane also hashes by, so what is sent is what is served.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { dirname, isAbsolute, join, relative, resolve } from "node:path"
import { toPosixPath, workerLoadsFile } from "@supatype/shared"

/** Every file under `dir` the worker loads ({@link workerLoadsFile}), by its `/` path under `dir` on every OS. */
export function readWorkerFiles(dir: string): Record<string, string> {
  const files: Record<string, string> = {}
  for (const entry of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    const fullPath = join(dir, entry)
    if (workerLoadsFile(entry) && statSync(fullPath).isFile()) files[toPosixPath(entry)] = readFileSync(fullPath, "utf8")
  }
  return files
}

/** A relative specifier in an import, export-from or dynamic import: the keyword part, the quote, and the specifier. */
const RELATIVE_SPECIFIER = /((?:from|import)\s*\(?\s*)(["'])(\.[^"']*)\2/g

/** Relative specifiers in `source`: `from "./…"` and `import("./…")`, every form resolved against the file's own path. */
export function relativeSpecifiers(source: string): string[] {
  const found = new Set<string>()
  for (const match of source.matchAll(RELATIVE_SPECIFIER)) found.add(match[3]!)
  return [...found].sort()
}

/**
 * `source` with each relative specifier replaced by `rewrite(specifier)`, found by the same pattern as
 * {@link relativeSpecifiers}. Only the specifier text changes; every other byte, quotes included, stays.
 */
export function rewriteRelativeSpecifiers(source: string, rewrite: (specifier: string) => string): string {
  return source.replace(RELATIVE_SPECIFIER, (_all, head: string, quote: string, specifier: string) => {
    return `${head}${quote}${rewrite(specifier)}${quote}`
  })
}

/** Whether `child` is `parent` or inside it. */
function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))
}

/**
 * The shared modules a function imports from outside its own directory, by their `/` path under
 * `functionsRoot`: the generated `_supatype/` helpers and the project's `_shared/`, the only places
 * outside a function the worker serves code from (a top-level `_` folder is never a route). Found by
 * following relative imports from every file of the function (`own`, by path under `base`; `ownDir` is its directory, absent for a `<name>.ts` function), and from each shared file in turn, so a
 * helper's own imports come with it. An import that resolves to no file, or to anything other than a
 * `_`-prefixed folder of the root, is left alone: the worker reports the import it cannot load.
 */
export function readSharedImports(
  functionsRoot: string,
  base: string,
  own: Record<string, string>,
  ownDir: string | undefined,
): Record<string, string> {
  const shared: Record<string, string> = {}
  const queue = Object.entries(own).map(([path, source]) => ({ dir: dirname(join(base, path)), source }))
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const specifier of relativeSpecifiers(next.source)) {
      const target = resolve(next.dir, specifier)
      if ((ownDir !== undefined && isInside(ownDir, target)) || !isInside(functionsRoot, target)) continue
      const key = toPosixPath(relative(functionsRoot, target))
      if (!key.startsWith("_") || key in shared || !workerLoadsFile(key)) continue
      if (!existsSync(target) || !statSync(target).isFile()) continue
      const source = readFileSync(target, "utf8")
      shared[key] = source
      queue.push({ dir: dirname(target), source })
    }
  }
  return shared
}
