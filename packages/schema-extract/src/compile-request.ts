/**
 * What Cloud's compile Job is asked, and what it answers (contract: Phase 15.8 phase 1).
 *
 * The request arrives as JSON on stdin from a process Cloud controls, but the files in it are what an
 * agent wrote, so every field is read as untrusted.
 */
import { isJsonObject } from "@supatype/shared"

/** One file of the schema tree an agent sent. `path` is relative to the schema root, `/` separated. */
export interface SentFile {
  path: string
  content: string
}

export interface CompileRequest {
  /** The schema entry file, one of `files`. */
  entry: string
  files: SentFile[]
  /** The rename journal (`supatype/renames.json` as parsed JSON), or null/absent for none. */
  renames?: unknown
  /** The `@supatype/types` version the project last pushed with. */
  typesVersion: string
}

export interface Diagnostic {
  file: string
  line: number
  message: string
}

/** The pieces of a `POST /hooks/deploy` body the schema decides (see manifest-maps.ts). */
export interface HookDeployShape {
  map: unknown
  validators: unknown
  cache: unknown
  tables: unknown
  models: unknown
  mcp_app: unknown
  handlerNames: string[]
}

export type CompileRefusal = "compile_failed" | "types_version_unavailable" | "config_refused"

export type CompileOutcome =
  | { ok: true; ast: unknown; hookDeploy: HookDeployShape; warnings: string[] }
  | { ok: false; error: CompileRefusal; message: string; diagnostics: Diagnostic[] }

/** A refusal with one diagnostic, or none when the problem is not in a file. */
export function refusal(error: CompileRefusal, message: string, diagnostics: Diagnostic[] = []): CompileOutcome {
  return { ok: false, error, message, diagnostics }
}

function isSentFile(value: unknown): value is SentFile {
  return isJsonObject(value) && typeof value["path"] === "string" && typeof value["content"] === "string"
}

/** The request in `raw`, or a refusal saying what is wrong with it. */
export function parseCompileRequest(raw: unknown): CompileRequest | CompileOutcome {
  if (!isJsonObject(raw)) return refusal("compile_failed", "The compile request is not a JSON object")
  const { entry, files, renames, typesVersion } = raw
  if (typeof entry !== "string" || entry === "") return refusal("compile_failed", "The compile request has no entry")
  if (typeof typesVersion !== "string" || typesVersion === "") {
    return refusal("types_version_unavailable", "The compile request names no @supatype/types version")
  }
  if (!Array.isArray(files) || !files.every(isSentFile)) {
    return refusal("compile_failed", "The compile request's files must be a list of { path, content }")
  }
  return { entry, files, typesVersion, ...(renames !== undefined && { renames }) }
}

/** True when `value` is a refusal rather than a request. */
export function isOutcome(value: CompileRequest | CompileOutcome): value is CompileOutcome {
  return "ok" in value
}
