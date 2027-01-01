/**
 * Cloud's schema compile: the files an agent sent in, the engine's AST and the hook deploy pieces out.
 *
 * The same extractor the CLI runs, over an in-memory file system holding the sent files. It reads type
 * syntax and runs no user code. Nothing is written, and nothing is read but the sent files and what a
 * feature package carried by the image brings (compile-packages.ts).
 * The project's `@supatype/types` version is not an input: the extractor reads the type syntax of the
 * sent files and resolves nothing against files on disk.
 *
 * A refusal is an answer, not a crash: `compile` returns it and the process exits 0.
 */
import { readFileSync } from "node:fs"
import { join, posix, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import type ts from "typescript"
import { isJsonObject } from "@supatype/shared"
import { hookDeployPieces } from "./manifest-maps.js"
import { parseRenameJournal, withRenameJournal } from "./rename-journal.js"
import type { ExtractedSchemaAstV2 } from "./schema-ast-v2.js"
import { extractSchemaAstFromSources, loadSourceFilesFrom, type SourceReader } from "./type-extractor.js"
import { importDiagnostics } from "./compile-imports.js"
import { carriedPackages, compiledPackage } from "./compile-packages.js"
import type { FeaturePackage } from "./feature-packages.js"
import { hooksModuleSource } from "./hooks-generator.js"
import { evaluateConfig, type CompileOptions } from "./compile-config.js"
import { clientBeside, modelsOutcome } from "./generated-files.js"
import {
  cleanSentPath,
  isOutcome,
  parseCompileRequest,
  refusal,
  type CompileOutcome,
  type CompileRequest,
  type ConfigOnlyOutcome,
  type ConfigOnlyRequest,
  type ModelsOutcome,
  type SentFile,
} from "./compile-request.js"

/** This package's version, read from its package.json: it names the compiler in every successful answer. */
export function compilerVersion(): string {
  const manifest: unknown = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
  const version = isJsonObject(manifest) ? manifest["version"] : undefined
  if (typeof version !== "string" || version === "") throw new Error("@supatype/schema-extract has no version in its package.json")
  return version
}

/** Where the sent files sit in the in-memory file system. Only ever compared with itself. */
const VIRTUAL_ROOT = resolve(sep, "supatype-schema")

/** This package's own folder, which in the image has the feature packages in its `node_modules`. */
const INSTALLED_AT = fileURLToPath(new URL("..", import.meta.url))

/** The sent files as an in-memory file system, keyed by absolute virtual path. */
interface SentFiles {
  reader: SourceReader
  absolute(relativePath: string): string
  relativeTo(absolutePath: string): string
}

function sentFiles(files: SentFile[]): SentFiles {
  const absolute = (rel: string): string => join(VIRTUAL_ROOT, ...rel.split("/"))
  const byPath = new Map(files.map((file) => [absolute(file.path), file.content]))
  return {
    reader: {
      exists: (abs) => byPath.has(abs),
      read: (abs) => byPath.get(abs) ?? "",
    },
    absolute,
    relativeTo: (abs) => relative(VIRTUAL_ROOT, abs).split(sep).join("/"),
  }
}

/** Why the request cannot be compiled at all, before any file is read. */
function requestRefusal(request: CompileRequest): CompileOutcome | undefined {
  const paths = request.files.map((file) => cleanSentPath(file.path))
  const bad = request.files.find((_, index) => paths[index] === undefined)
  if (bad !== undefined) return refusal("compile_failed", `"${bad.path}" is not a path inside the schema folder`)
  const config = paths.find((path) => path !== undefined && posix.basename(path) === "supatype.config.ts")
  if (config !== undefined || posix.basename(request.entry) === "supatype.config.ts") {
    return refusal("config_refused", "supatype.config.ts cannot be compiled here: push this from the CLI")
  }
  const posing = paths.find((path) => path?.split("/").includes("node_modules"))
  if (posing !== undefined) {
    return refusal("compile_failed", `"${posing}" cannot be sent: a node_modules folder is for installed packages`)
  }
  const entry = cleanSentPath(request.entry)
  if (entry === undefined || !paths.includes(entry)) {
    return refusal("compile_failed", `The entry "${request.entry}" is not one of the files sent`)
  }
  return undefined
}

/** Every sent TypeScript file that imports something the compile refuses. */
function importRefusal(parsed: ts.SourceFile[], files: SentFiles, reader: SourceReader): CompileOutcome | undefined {
  const diagnostics = parsed.flatMap((sourceFile) =>
    importDiagnostics(sourceFile, files.relativeTo(sourceFile.fileName), reader),
  )
  if (diagnostics.length === 0) return undefined
  return refusal("compile_failed", `${diagnostics.length} import(s) are not allowed: ${diagnostics[0]?.message ?? ""}`, diagnostics)
}

/** Reads a `sqlFile` from the sent files and notes each one it found, so the outcome can name it as reached. */
function recordingReader(files: SentFiles, reached: Set<string>): (abs: string) => string | undefined {
  return (abs) => {
    if (!files.reader.exists(abs)) return undefined
    reached.add(files.relativeTo(abs))
    return files.reader.read(abs)
  }
}

function extractedOrRefusal(
  parsed: ts.SourceFile[],
  files: SentFiles,
  entry: string,
  reached: Set<string>,
): ExtractedSchemaAstV2 | CompileOutcome {
  const readFile = recordingReader(files, reached)
  try {
    const ast = extractSchemaAstFromSources(parsed, { projectRoot: VIRTUAL_ROOT, readFile })
    return ast ?? refusal("compile_failed", "The schema declares no models")
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return refusal("compile_failed", message, [{ file: entry, line: 1, message }])
  }
}

function withRenames(ast: ExtractedSchemaAstV2, renames: unknown): ExtractedSchemaAstV2 | CompileOutcome {
  if (renames === undefined || renames === null) return ast
  try {
    return withRenameJournal(ast, parseRenameJournal(renames))
  } catch (err) {
    return refusal("compile_failed", err instanceof Error ? err.message : String(err))
  }
}

/** `ast` naming the packages it uses, as the CLI's extraction of the same schema does. */
function withPackages(ast: ExtractedSchemaAstV2, used: readonly FeaturePackage[]): ExtractedSchemaAstV2 {
  if (used.length === 0) return ast
  return { ...ast, featurePackages: used.map(({ name, version }) => ({ name, version })) }
}

/** The answer for a schema that compiled: `reached` are the sent files it took, `used` the packages. */
function successOutcome(
  ast: ExtractedSchemaAstV2,
  reached: ReadonlySet<string>,
  used: readonly FeaturePackage[],
  generate: boolean | undefined,
): CompileOutcome {
  return {
    ok: true,
    ast,
    hookDeploy: hookDeployPieces(ast),
    warnings: ast.warnings ?? [],
    compilerVersion: compilerVersion(),
    reachedFiles: [...reached].sort(),
    ...(generate === true && clientBeside(ast)),
    ...(used.length > 0 && { packages: used.map(compiledPackage), hooksAdapter: hooksModuleSource(ast) }),
  }
}

/** The compile of a request that was not refused outright. */
function compiledOutcome(request: CompileRequest, installedAt: string): CompileOutcome {
  const files = sentFiles(request.files)
  const packages = carriedPackages(files.reader, VIRTUAL_ROOT, installedAt)
  const parsed = loadSourceFilesFrom(files.absolute(request.entry), packages.reader)
  const importProblem = importRefusal(parsed, files, packages.reader)
  if (importProblem !== undefined) return importProblem
  // The parser writes "/" on every system; the readers are keyed by this system's own paths.
  const paths = parsed.map((sourceFile) => resolve(sourceFile.fileName))
  // A package's file is not one the agent sent, so it is never named as reached.
  const reached = new Set(paths.filter((path) => files.reader.exists(path)).map(files.relativeTo))
  const extracted = extractedOrRefusal(parsed, files, request.entry, reached)
  if (isOutcome(extracted)) return extracted
  const used = packages.used(paths)
  const ast = withRenames(withPackages(extracted, used), request.renames)
  return isOutcome(ast) ? ast : successOutcome(ast, reached, used, request.generate)
}

/** Reads only the config: the answer for a request that has no entry yet. */
function configOnlyOutcome(request: ConfigOnlyRequest, options: CompileOptions): CompileOutcome | ConfigOnlyOutcome {
  const bad = request.files.find((file) => cleanSentPath(file.path) === undefined)
  if (bad !== undefined) return refusal("compile_failed", `"${bad.path}" is not a path inside the schema folder`)
  return { ok: true, configOnly: true, ...evaluateConfig(request.config.path, request.files, options) }
}

/** What a request is answered with: a config-only or models-only request gets that alone, any other the compile. */
export function answerRequest(raw: unknown, options: CompileOptions = {}): CompileOutcome | ConfigOnlyOutcome | ModelsOutcome {
  const request = parseCompileRequest(raw)
  if (!isOutcome(request) && "configOnly" in request) return configOnlyOutcome(request, options)
  if (!isOutcome(request) && "modelsOnly" in request) return modelsOutcome(request)
  return compileSchema(raw, options)
}

/** Compile what an agent sent. Always answers; a crash is a bug, not a refusal. */
export function compileSchema(raw: unknown, options: CompileOptions = {}): CompileOutcome {
  const request = parseCompileRequest(raw)
  if (isOutcome(request)) return request
  if ("configOnly" in request || "modelsOnly" in request) return refusal("compile_failed", "The compile request has no entry")
  const refused = requestRefusal(request)
  return refused ?? compiledOutcome(request, options.installedAt ?? INSTALLED_AT)
}
