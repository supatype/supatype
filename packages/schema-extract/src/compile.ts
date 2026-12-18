/**
 * Cloud's schema compile: the files an agent sent in, the engine's AST and the hook deploy pieces out.
 *
 * The same extractor the CLI runs, over an in-memory file system holding only the sent files. It
 * reads type syntax and runs no user code. Nothing is written, and nothing is read but the sent files.
 * The project's `@supatype/types` version is not an input: the extractor reads the type syntax of the
 * sent files and resolves nothing against files on disk.
 *
 * A refusal is an answer, not a crash: `compile` returns it and the process exits 0.
 */
import { readFileSync } from "node:fs"
import { join, posix, relative, resolve, sep } from "node:path"
import type ts from "typescript"
import { isJsonObject } from "@supatype/shared"
import { hookDeployPieces } from "./manifest-maps.js"
import { parseRenameJournal, withRenameJournal } from "./rename-journal.js"
import type { ExtractedSchemaAstV2 } from "./schema-ast-v2.js"
import { extractSchemaAstFromSources, loadSourceFilesFrom, type SourceReader } from "./type-extractor.js"
import { importDiagnostics } from "./compile-imports.js"
import { evaluateConfig, type CompileOptions } from "./compile-config.js"
import {
  cleanSentPath,
  isOutcome,
  parseCompileRequest,
  refusal,
  type CompileOutcome,
  type CompileRequest,
  type ConfigAnswer,
  type ConfigOnlyOutcome,
  type ConfigOnlyRequest,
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
  const wanted = request.config?.path
  const config = paths.find((path) => path !== undefined && path !== wanted && posix.basename(path) === "supatype.config.ts")
  if (config !== undefined || posix.basename(request.entry) === "supatype.config.ts") {
    return refusal("config_refused", "supatype.config.ts cannot be compiled here: push this from the CLI")
  }
  const entry = cleanSentPath(request.entry)
  if (entry === undefined || !paths.includes(entry)) {
    return refusal("compile_failed", `The entry "${request.entry}" is not one of the files sent`)
  }
  return undefined
}

/** Every sent TypeScript file that imports something the compile refuses. */
function importRefusal(parsed: ts.SourceFile[], files: SentFiles): CompileOutcome | undefined {
  const diagnostics = parsed.flatMap((sourceFile) =>
    importDiagnostics(sourceFile, files.relativeTo(sourceFile.fileName), files.reader),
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

/** What reading the project config adds to an accepted compile, when the request asked for it. */
function configAnswer(request: CompileRequest, options: CompileOptions): ConfigAnswer | undefined {
  return request.config === undefined ? undefined : evaluateConfig(request.config.path, request.files, options)
}

/** Reads only the config: the answer for a request that has no entry yet. */
function configOnlyOutcome(request: ConfigOnlyRequest, options: CompileOptions): CompileOutcome | ConfigOnlyOutcome {
  const bad = request.files.find((file) => cleanSentPath(file.path) === undefined)
  if (bad !== undefined) return refusal("compile_failed", `"${bad.path}" is not a path inside the schema folder`)
  return { ok: true, configOnly: true, ...evaluateConfig(request.config.path, request.files, options) }
}

/** What a request is answered with: a config-only request gets the config alone, any other the compile. */
export function answerRequest(raw: unknown, options: CompileOptions = {}): CompileOutcome | ConfigOnlyOutcome {
  const request = parseCompileRequest(raw)
  if (!isOutcome(request) && "configOnly" in request) return configOnlyOutcome(request, options)
  return compileSchema(raw, options)
}

/** Compile what an agent sent. Always answers; a crash is a bug, not a refusal. */
export function compileSchema(raw: unknown, options: CompileOptions = {}): CompileOutcome {
  const request = parseCompileRequest(raw)
  if (isOutcome(request)) return request
  if ("configOnly" in request) return refusal("compile_failed", "The compile request has no entry")
  const refused = requestRefusal(request)
  if (refused !== undefined) return refused
  const files = sentFiles(request.files)
  const entry = files.absolute(request.entry)
  const parsed = loadSourceFilesFrom(entry, files.reader)
  const importProblem = importRefusal(parsed, files)
  if (importProblem !== undefined) return importProblem
  const reached = new Set(parsed.map((sourceFile) => files.relativeTo(sourceFile.fileName)))
  const extracted = extractedOrRefusal(parsed, files, request.entry, reached)
  if (isOutcome(extracted)) return extracted
  const ast = withRenames(extracted, request.renames)
  if (isOutcome(ast)) return ast
  return {
    ok: true,
    ast,
    hookDeploy: hookDeployPieces(ast),
    warnings: ast.warnings ?? [],
    compilerVersion: compilerVersion(),
    reachedFiles: [...reached].sort(),
    ...configAnswer(request, options),
  }
}
