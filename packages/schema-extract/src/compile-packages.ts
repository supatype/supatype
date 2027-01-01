/**
 * The feature packages Cloud's compile carries: installed beside this compiler in its image, so a sent
 * schema can name one and the answer brings everything the package adds.
 *
 * A package's schema file is read under a path inside the sent files' virtual folder, where the CLI would
 * find it in `node_modules`. It is the only file on disk the compile's reader gives out.
 */
import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { flattenHookSource, isJsonObject, isRecordOf, parseJsonObject } from "@supatype/shared"
import { featureSchemaPackage, findFeaturePackage, handlerSources, type FeaturePackage } from "./feature-packages.js"
import type { CompiledPackage } from "./compile-request.js"
import type { SourceReader } from "./type-extractor.js"

export interface CarriedPackages {
  /** The sent files, with the schema of each carried package they name. */
  reader: SourceReader
  /** The packages whose schema is among `paths`. */
  used(paths: readonly string[]): FeaturePackage[]
}

/** `sent` with the packages found from `installedAt` placed under `virtualRoot/node_modules`. */
export function carriedPackages(sent: SourceReader, virtualRoot: string, installedAt: string): CarriedPackages {
  const schemas = new Map<string, FeaturePackage>()
  const resolvePackage = (specifier: string): string | undefined => {
    const name = featureSchemaPackage(specifier)
    const pkg = name === undefined ? undefined : findFeaturePackage(name, installedAt)
    if (pkg === undefined) return undefined
    const path = join(virtualRoot, "node_modules", ...pkg.name.split("/"), relative(pkg.root, pkg.schema))
    schemas.set(path, pkg)
    return path
  }
  return {
    reader: {
      exists: (abs) => schemas.has(abs) || sent.exists(abs),
      read: (abs) => {
        const pkg = schemas.get(abs)
        return pkg === undefined ? sent.read(abs) : readFileSync(pkg.schema, "utf8")
      },
      resolvePackage,
    },
    used: (paths) => [...schemas].filter(([path]) => paths.includes(path)).map(([, pkg]) => pkg),
  }
}

/** The compiled integration definitions a package ships. A package from before them has none. */
function integrationsOf(pkg: FeaturePackage): Record<string, object> {
  if (pkg.integrations === undefined) return {}
  const parsed = parseJsonObject(readFileSync(pkg.integrations, "utf8"))
  if (!parsed.ok || !isRecordOf(isJsonObject)(parsed.value)) {
    throw new Error(`${pkg.name} ${pkg.version}: ${pkg.integrations} is not a map of integration definitions`)
  }
  return parsed.value
}

/** The handlers in `dir`, importing the adapter from beside them, which is where Cloud keeps it. */
function hookSources(dir: string): Record<string, string> {
  return Object.fromEntries(Object.entries(handlerSources(dir)).map(([name, source]) => [name, flattenHookSource(source)]))
}

/** Everything `pkg` brings to a project. */
export function compiledPackage(pkg: FeaturePackage): CompiledPackage {
  return {
    name: pkg.name,
    version: pkg.version,
    hooks: hookSources(pkg.handlers.hooks),
    functions: handlerSources(pkg.handlers.functions),
    starters: hookSources(pkg.starters),
    serviceRole: pkg.serviceRole,
    integrations: integrationsOf(pkg),
  }
}
