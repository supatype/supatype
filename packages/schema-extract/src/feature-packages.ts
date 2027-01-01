/**
 * Feature packages: an installed `@supatype/*` package that brings its own models, hooks, functions and
 * client methods. Its package.json says where each is, under `supatype`.
 *
 * Only the names in {@link FEATURE_PACKAGES} are ever read. A package's functions can run with the
 * service role key, so which packages may bring them is decided here and not by what a schema imports.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { isJsonObject, isString, parseJsonObject, resolveInside, toPosixPath } from "@supatype/shared"
import type { FeaturePackageAst } from "./schema-ast-v2.js"

export const FEATURE_PACKAGES: readonly string[] = ["@supatype/stripe"]

/** The newest `supatype.feature` contract this code reads. */
const FEATURE_CONTRACT = 1

export type HandlerKind = "hooks" | "functions"

/** An installed feature package. Every path is absolute and inside `root`. */
export interface FeaturePackage {
  name: string
  version: string
  /** The folder its package.json is in. */
  root: string
  /** The schema file `<name>/schema` stands for. */
  schema: string
  /** The folder of each kind of handler, one module a file. */
  handlers: Record<HandlerKind, string>
  /** Hooks written into a project once, which are the project's own from then on. */
  starters: string
  /** Its own functions that run with the service role key. */
  serviceRole: string[]
  /** Its integration definitions, compiled when it was built. Older packages have none. */
  integrations?: string
}

/** `@supatype/stripe/schema` as its package name, when it is a feature package's schema. */
export function featureSchemaPackage(specifier: string): string | undefined {
  return FEATURE_PACKAGES.find((name) => specifier === `${name}/schema`)
}

/** The feature package an absolute path is inside, by its `node_modules` folder. */
export function featurePackageOfPath(path: string): string | undefined {
  return FEATURE_PACKAGES.find((name) => toPosixPath(path).includes(`/node_modules/${name}/`))
}

/** The feature packages `paths` reach, for the schema's AST. */
export function featurePackagesOfPaths(paths: readonly string[]): FeaturePackageAst[] {
  return FEATURE_PACKAGES.flatMap((name) => {
    const reached = paths.find((path) => featurePackageOfPath(path) === name)
    return reached === undefined ? [] : [{ name, version: requireFeaturePackage(name, dirname(reached)).version }]
  })
}

/** The package at `root`, read from its package.json. */
export function readFeaturePackage(root: string): FeaturePackage {
  const manifest = parseJsonObject(readFileSync(join(root, "package.json"), "utf8"))
  const { name, version, supatype } = manifest.ok ? manifest.value : {}
  if (!isString(name) || !isString(version)) throw new Error(`${root} has no name and version in its package.json`)
  const feature = isJsonObject(supatype) ? supatype : {}
  if (feature["feature"] !== FEATURE_CONTRACT) {
    throw new Error(`${name} ${version} was made for another version of the Supatype CLI. Install matching versions of both.`)
  }
  const inside = (key: string): string => {
    const path = feature[key]
    const found = isString(path) ? resolveInside(root, path) : undefined
    if (found === undefined) throw new Error(`${name} ${version}: supatype.${key} in its package.json is not a path inside the package`)
    return found
  }
  const serviceRole = feature["serviceRole"]
  return {
    name,
    version,
    root,
    schema: inside("schema"),
    handlers: { hooks: inside("hooks"), functions: inside("functions") },
    starters: inside("starters"),
    serviceRole: Array.isArray(serviceRole) ? serviceRole.filter(isString) : [],
    ...(feature["integrations"] !== undefined && { integrations: inside("integrations") }),
  }
}

/** The installed package `name` as Node would find it from `fromDir`, or undefined. */
export function findFeaturePackage(name: string, fromDir: string): FeaturePackage | undefined {
  for (let dir = fromDir; ; dir = dirname(dir)) {
    const root = join(dir, "node_modules", ...name.split("/"))
    if (existsSync(join(root, "package.json"))) return named(readFeaturePackage(root), name)
    if (dirname(dir) === dir) return undefined
  }
}

/** `pkg`, refused when the folder called `name` holds another package. */
function named(pkg: FeaturePackage, name: string): FeaturePackage {
  if (pkg.name !== name) throw new Error(`${pkg.root} should be ${name} but its package.json says ${pkg.name}`)
  return pkg
}

/** The installed package `name`, or an error that says how to install it. */
export function requireFeaturePackage(name: string, fromDir: string): FeaturePackage {
  const found = findFeaturePackage(name, fromDir)
  if (found === undefined) throw new Error(`The schema uses ${name}, but it is not installed. Run: npm install ${name}`)
  return found
}

/** Every module in `dir` as name to source: one a file, which is all Cloud's worker takes of a hook. */
export function handlerSources(dir: string): Record<string, string> {
  if (!existsSync(dir)) return {}
  const files = readdirSync(dir).filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts")).sort()
  return Object.fromEntries(files.map((file) => [file.slice(0, -3), readFileSync(join(dir, file), "utf8")]))
}
