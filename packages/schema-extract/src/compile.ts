/**
 * Cloud's schema compile: the files an agent sent in, the engine's AST and the hook deploy pieces out.
 *
 * The same extractor the CLI runs, over an in-memory file system holding only the sent files. It
 * reads type syntax and runs no user code. Nothing is written, and nothing is read but the sent files
 * and the check that the project's `@supatype/types` version is one this image carries.
 *
 * A refusal is an answer, not a crash: `compile` returns it and the process exits 0.
 */
import { existsSync } from "node:fs"
import { join, posix, relative, resolve, sep } from "node:path"
import type ts from "typescript"
import { hookDeployPieces } from "./manifest-maps.js"
import { parseRenameJournal, withRenameJournal } from "./rename-journal.js"
import type { ExtractedSchemaAstV2 } from "./schema-ast-v2.js"
import { extractSchemaAstFromSources, loadSourceFilesFrom, type SourceReader } from "./type-extractor.js"
import { importDiagnostics } from "./compile-imports.js"
import {
  isOutcome,
  parseCompileRequest,
  refusal,
  type CompileOutcome,
  type CompileRequest,
  type SentFile,
} from "./compile-request.js"

export interface CompileOptions {
  /** Where each carried `@supatype/types` version lives: `<typesRoot>/<version>/node_modules/@supatype/types`. */
  typesRoot: string
}

/** Where the sent files sit in the in-memory file system. Only ever compared with itself. */
const VIRTUAL_ROOT = resolve(sep, "supatype-schema")

/** The sent files as an in-memory file system, keyed by absolute virtual path. */
interface SentFiles {
  reader: SourceReader
  absolute(relativePath: string): string
  relativeTo(absolutePath: string): string
}

/** `path` as a clean relative `/` path inside the schema root, or undefined when it is not one. */
export function cleanSentPath(path: string): string | undefined {
  if (path === "" || path.includes("\\") || path.includes("\0") || path.startsWith("/")) return undefined
  const normal = posix.normalize(path)
  return normal === ".." || normal.startsWith("../") || normal === "." ? undefined : normal
}

function sentFiles(files: SentFile[]): SentFiles {
  const absolute = (rel: string): string => join(VIRTUAL_ROOT, ...rel.split("/"))
  const byPath = new Map(files.map((file) => [absolute(cleanSentPath(file.path) ?? file.path), file.content]))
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
function requestRefusal(request: CompileRequest, options: CompileOptions): CompileOutcome | undefined {
  const paths = request.files.map((file) => cleanSentPath(file.path))
  const bad = request.files.find((_, index) => paths[index] === undefined)
  if (bad !== undefined) return refusal("compile_failed", `"${bad.path}" is not a path inside the schema folder`)
  const config = paths.find((path) => path !== undefined && posix.basename(path) === "supatype.config.ts")
  if (config !== undefined || posix.basename(request.entry) === "supatype.config.ts") {
    return refusal("config_refused", "supatype.config.ts cannot be compiled here: push this from the CLI")
  }
  const entry = cleanSentPath(request.entry)
  if (entry === undefined || !paths.includes(entry)) {
    return refusal("compile_failed", `The entry "${request.entry}" is not one of the files sent`)
  }
  return typesRefusal(request.typesVersion, options)
}

function typesRefusal(version: string, options: CompileOptions): CompileOutcome | undefined {
  const safe = /^[0-9A-Za-z][0-9A-Za-z.+_-]*$/.test(version) && !version.includes("..")
  const dir = join(options.typesRoot, version, "node_modules", "@supatype", "types")
  if (safe && existsSync(dir)) return undefined
  return refusal("types_version_unavailable", `@supatype/types ${version} is not carried by this compile image`)
}

/** Every sent TypeScript file that imports something the compile refuses. */
function importRefusal(parsed: ts.SourceFile[], files: SentFiles): CompileOutcome | undefined {
  const diagnostics = parsed.flatMap((sourceFile) =>
    importDiagnostics(sourceFile, files.relativeTo(sourceFile.fileName), files.reader),
  )
  if (diagnostics.length === 0) return undefined
  return refusal("compile_failed", `${diagnostics.length} import(s) are not allowed: ${diagnostics[0]?.message ?? ""}`, diagnostics)
}

function extractedOrRefusal(parsed: ts.SourceFile[], files: SentFiles, entry: string): ExtractedSchemaAstV2 | CompileOutcome {
  const readFile = (abs: string): string | undefined => (files.reader.exists(abs) ? files.reader.read(abs) : undefined)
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

function isRefusal(value: ExtractedSchemaAstV2 | CompileOutcome): value is CompileOutcome {
  return "ok" in value
}

/** Compile what an agent sent. Always answers; a crash is a bug, not a refusal. */
export function compileSchema(raw: unknown, options: CompileOptions): CompileOutcome {
  const request = parseCompileRequest(raw)
  if (isOutcome(request)) return request
  const refused = requestRefusal(request, options)
  if (refused !== undefined) return refused
  const files = sentFiles(request.files)
  const entry = files.absolute(cleanSentPath(request.entry) ?? request.entry)
  const parsed = loadSourceFilesFrom(entry, files.reader)
  const importProblem = importRefusal(parsed, files)
  if (importProblem !== undefined) return importProblem
  const extracted = extractedOrRefusal(parsed, files, request.entry)
  if (isRefusal(extracted)) return extracted
  const ast = withRenames(extracted, request.renames)
  if (isRefusal(ast)) return ast
  return { ok: true, ast, hookDeploy: hookDeployPieces(ast), warnings: ast.warnings ?? [] }
}
