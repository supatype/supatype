/**
 * Which functions a feature package's own code runs as with the service role key, read from disk.
 *
 * A grant is given only to a file that is exactly what the installed package writes, whenever the
 * list is worked out: at a push, a deploy and a stack's start. An edited file, or a person's own
 * function of the same name, gets nothing: the package vouches for its own code and for no other.
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { FEATURE_PACKAGES, findFeaturePackage, handlerSources, type FeaturePackage } from "@supatype/schema-extract/feature-packages"

/** How every file written from a feature package starts. */
const GENERATED_FROM = "// Generated from "

/** The mark that ends the first line: a hash of the handler's name and everything below the line. */
const MARK = /^.*\[(\w+)\]\n/

const markOf = (handler: string, source: string): string =>
  createHash("sha256").update(`${handler}\n${source}`).digest("hex").slice(0, 16)

/** The handler called `handler` as it is written into the project. */
export function generatedHandler(pkg: FeaturePackage, handler: string, source: string): string {
  return `${GENERATED_FROM}${pkg.name} ${pkg.version}. Do not edit: every push writes it again. [${markOf(handler, source)}]\n${source}`
}

/** Whether `text` began as a feature package's, whichever version, edited since or not. */
export function isGeneratedHandler(text: string): boolean {
  return FEATURE_PACKAGES.some((name) => text.startsWith(`${GENERATED_FROM}${name} `))
}

/**
 * Whether `text` is still what was written for `handler`. An edited file is not, and nor is a copy
 * a developer made under another name to start their own from: neither may be removed.
 */
export function isUntouchedHandler(handler: string, text: string): boolean {
  const mark = MARK.exec(text)
  return isGeneratedHandler(text) && mark !== null && mark[1] === markOf(handler, text.slice(mark[0].length))
}

/** The file at `path`, or undefined. Line endings are evened out, as a Windows checkout changes them. */
export function readHandler(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, "utf8").replace(/\r\n/g, "\n") : undefined
}

/** Where a handler called `name` goes under `dir`. */
export function handlerPath(dir: string, name: string): string {
  return join(dir, name, "index.ts")
}

/** The functions in `functionsDir` that run with the service role key because a feature package wrote them. */
export function featureServiceRoles(schemaPath: string, functionsDir: string): string[] {
  return FEATURE_PACKAGES.flatMap((name) => {
    const pkg = findFeaturePackage(name, dirname(schemaPath))
    if (pkg === undefined) return []
    const sources = handlerSources(pkg.handlers.functions)
    return pkg.serviceRole.filter((fn) => {
      const source = sources[fn]
      // Beside a flat file of the same name, which of the two the worker serves is not ours to say.
      if (existsSync(join(functionsDir, `${fn}.ts`))) return false
      return source !== undefined && readHandler(handlerPath(functionsDir, fn)) === generatedHandler(pkg, fn, source)
    })
  })
}
