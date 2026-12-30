/**
 * engine-client.ts: subprocess-based engine invocation.
 *
 * Replaces the former HTTP-based engine client (Docker container API).
 * All callers use the same interface; only the transport changed.
 *
 * The engine binary reads a request JSON file passed via --request-file and
 * writes a response JSON to stdout.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { spawnComposeEngine, spawnEngineImage, type ComposeEngineTarget, type EngineImageTarget } from "./compose-engine-run.js"
import type { DockerAnswer } from "./docker-exec.js"
import { ENGINE_SERVICE } from "./compose-engine-service.js"
import { errorMessage, spawnFailureText } from "./error-message.js"
import type { Capabilities } from "./engine-ownership-gate.js"
import type { RenameCandidate } from "@supatype/schema-extract/rename-journal"
import { hasProjectConfig, loadConfig } from "./config.js"
import type { RealtimeChannelMode } from "@supatype/schema-extract/schema-ast-v2"
import { cachedBinaryPath, currentPlatform, newestCachedVersion } from "./binary-cache.js"
import { ensureBinary } from "./ensure-binary.js"
import { findJsonLine } from "./engine-json-line.js"
import { auditFlags, auditWhenSupported } from "./push-audit.js"
import { runCaptured, type CapturedRun } from "./run-captured.js"
import { ENGINE_BUSY, ENGINE_BUSY_WORDING, engineBusySentence, isUnknown, toPosixPath, type Guard } from "@supatype/shared"

// ---------------------------------------------------------------------------
// Types (kept for backward compatibility with existing callers)
// ---------------------------------------------------------------------------

/**
 * One differ operation. The engine tags each with `type` and sends the fields its variant has; an
 * `AlterColumn` with nothing to warn about sends `warning: null`. `index`, `name` and `fields`
 * differ in shape between engines and servers, so they are read with checks where they are read.
 */
export interface Operation {
  type?: string
  kind?: string
  description?: string
  risk?: "safe" | "warn" | "danger" | "cautious" | "destructive"
  warning?: string | null
  sql?: string
  table?: string
  column?: string
  constraint?: string
  index_name?: string
  index?: unknown
  name?: unknown
  fields?: unknown
}

/**
 * What the engine's reconcile decided about one object it owns (schema-engine `ledger::reconcile`).
 * A kind that has moved onto the ledger is planned here rather than as an operation.
 */
export interface ReconcileAction {
  /**
   * `create`, `adopt`, `conflict`, `recreate`, `replace`, `drift`, `keep`, `drop`, `forget`
   * and `released` are the ones the CLI shows; the engine also sends `restate`, `rename` and
   * `rebuild`, and may add more, so any string is accepted.
   */
  action: string
  key: { kind: string; schema: string; parent: string; name: string }
  /**
   * An action the parent statement already carries out (a constraint inline in `CREATE TABLE`, or
   * recreated with its table). Sent on `create`, `recreate`, `replace` and `drift`.
   */
  inline?: boolean
  /** Why an `adopt` is ours: `stamped`, `structure_matches`, `deparses_equal`, `owned_schema`, `declared`, ... */
  reason?: string
  /** A `drift` on a policy, grant, label or RLS attribute: putting it back changes who sees what. */
  security_relevant?: boolean
  recorded_def?: string
  live_def?: string
  /** The statement a `create`, `recreate` or `replace` runs. */
  create_sql?: string
  /**
   * On a `replace`: the object was also changed outside Supatype since the last apply, which the
   * replacement overwrites. Where it decides access, a push asks first (plan 3.5).
   */
  drifted?: {
    recorded_def: string
    live_def: string
    live_fp?: string
    /** Why it could not be compared with what Supatype made, when it could not: treated as changed (F16). */
    unchecked?: string
  }
}

/** One object in a doctor or adopt report, as the engine names it. */
export interface DoctorItem {
  kind: string
  table: string
  name: string
  fields: string[]
  message: string
  /** What Supatype recorded, for a drifted object. */
  recorded?: string
  /** What the database holds now, for a drifted or conflicting object. */
  live?: string
}

/**
 * What the engine's `adopt` reports, previewing or applying. Since the ledger it lists the objects
 * it hands over (`adopt`), takes back (`release`) and hands back again (`reclaim`), and writes
 * ledger rows; an engine from before
 * listed the comment stamps it would write (`stampStatements`) and counted them (`stamped`).
 */
export interface AdoptOutcome {
  status?: string
  adopt?: DoctorItem[]
  release?: DoctorItem[]
  reclaim?: DoctorItem[]
  stampStatements?: string[]
  stamped?: number
}

export interface DiffResult {
  operations: Operation[]
  /** Absent from engines older than the ledger. */
  reconcile?: ReconcileAction[]
  warnings?: string[]
  /** Drops and adds a person may have meant as renames. Absent from engines that guessed them. */
  renameCandidates?: RenameCandidate[]
  /**
   * What the engine refuses without `force`, each under a `<kind>:<target>` key: destructive
   * operations, and what no operation's risk shows (`consentChanges`). Absent from older engines.
   */
  consent?: ConsentItem[]
  /** What each API role may do on each model's table, now and after the push. Absent from older engines. */
  access?: RoleAccess[]
  /** What the push does to realtime channels. Absent from engines that do not emit them. */
  channels?: ChannelChange[]
  /** The realtime channel mode before and after the push, when it changes or is stated. */
  realtimeMode?: { before: RealtimeChannelMode; after: RealtimeChannelMode }
}

/** One thing a push needs a person's say for, by the key the engine knows it by. */
export interface ConsentItem {
  key: string
  message: string
}

/**
 * One realtime channel the push adds, removes or changes: which operations' rules changed, for
 * a change. The engine owns the before state, so the CLI only says what it is told.
 */
export interface ChannelChange {
  name: string
  pattern: string
  change: "added" | "removed" | "changed"
  operations?: Array<"join" | "send" | "track">
}

/**
 * One API role's access to one model's table (schema-engine `access_summary::RoleAccess`), as rule
 * verbs (`read`, `create`, `update`, `delete`): what the database grants now, and what the push leaves.
 */
/** One operation a role can reach, and which rows: "all rows" or "rows decided by rule". */
export interface EffectiveAccess {
  verb: string
  rows: string
}

export interface RoleAccess {
  model: string
  table: string
  role: string
  before: string[]
  after: string[]
  /**
   * What the role can reach once the push applies, from the rules rather than the grants: a verb a
   * `Private` rule shuts out is missing here though `after` lists it. Absent from an older engine.
   */
  effective?: EffectiveAccess[]
  /** A many-to-many junction table: a link between two models. */
  link?: boolean
  /** What a link denies every API role because the engine could not derive it, and why. */
  denied?: { verbs: string[]; reason: string }
}

export interface IntrospectResult {
  models: Array<{
    name: string
    table: string
    columns: Array<{
      name: string
      type: string
      nullable: boolean
      default?: string
      primaryKey?: boolean
      unique?: boolean
      references?: { table: string; column: string }
    }>
  }>
}

export interface EngineResult<T = unknown> {
  ok: boolean
  data: T
  message?: string
  error?: string
}

export class EngineError extends Error {
  constructor(
    message: string,
    public readonly endpoint: string,
    public readonly exitCode: number | null,
    /** What the engine printed on stdout. A refused push puts its machine-readable reason there. */
    public readonly stdout = "",
    /** A refusal the CLI acts on by name, such as `engine_busy`. */
    public readonly reason?: string,
  ) {
    super(message)
    this.name = "EngineError"
  }
}

// ---------------------------------------------------------------------------
// Engine binary resolution
// ---------------------------------------------------------------------------

let _engineBin: string | null = null

async function getEngineBin(): Promise<string> {
  if (_engineBin) return _engineBin

  const cwd = process.cwd()
  // In a project, the project decides: its pin, its `overrides.engine`, downloading on a miss so a
  // fresh machine self-heals. Any failure there is the answer, never a reason to run some other
  // engine. Falling back to the newest cached engine on every error is how a mistyped
  // `overrides.engine` ran a cached 0.6.0, and `doctor` reported "No drift" from it (A2-N2).
  _engineBin = hasProjectConfig(cwd) ? await ensureBinary("engine", loadConfig(cwd)) : newestCachedEngine()
  return _engineBin
}

/** Outside a project there is nothing to choose by, so the newest engine in the cache. */
function newestCachedEngine(): string {
  const platform = currentPlatform()
  const version = newestCachedVersion("engine", platform)
  if (version === undefined) throw new Error("Engine binary not found. Run: supatype update")
  return cachedBinaryPath("engine", version, platform)
}

/** The engine binary this process runs, resolved (and downloaded if need be) once. */
export async function engineBinPath(): Promise<string> {
  return getEngineBin()
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Verify the engine binary is accessible. Throws if not found. */
export async function ensureEngine(): Promise<void> {
  await getEngineBin()
}

/** Check if the engine can be invoked. Returns true/false. */
export async function engineHealth(): Promise<boolean> {
  return (await engineVersionCheck()).ok
}

/** What running the host engine binary's `--version` found: the binary and its answer, or why not. */
export type EngineVersionCheck =
  | { ok: true; bin: string; version: string }
  | { ok: false; bin: string | undefined; reason: string }

/** Run the host engine binary's `--version`, which is the whole of what `engine status` can check. */
export async function engineVersionCheck(): Promise<EngineVersionCheck> {
  let bin: string
  try {
    bin = await getEngineBin()
  } catch (err) {
    return { ok: false, bin: undefined, reason: errorMessage(err) }
  }
  const result = await runCaptured(bin, ["--version"])
  if (result.status === 0) return { ok: true, bin, version: result.stdout.trim() }
  const reason = spawnFailureText({ status: result.status, stderr: result.stderr, error: result.error })
  return { ok: false, bin, reason }
}

/**
 * Invoke the engine and return a typed result.
 *
 * The endpoint maps to a subcommand:
 *   /diff        → engine diff
 *   /push        → engine push
 *   /generate    → engine generate
 *   /migrations  → engine migrations
 *   /introspect  → engine introspect
 *   /admin       → engine admin (admin-config JSON on stdout)
 *   /seed        → engine seed (result document JSON on stdout)
 */
export async function engineRequest(endpoint: string, body: Record<string, unknown>): Promise<unknown>
export async function engineRequest<T>(
  endpoint: string,
  body: Record<string, unknown>,
  guard: Guard<T>,
  compose?: ContainerEngine,
): Promise<T>
export async function engineRequest(
  endpoint: string,
  body: Record<string, unknown>,
  guard: Guard<unknown> = isUnknown,
  compose?: ContainerEngine,
): Promise<unknown> {
  if (compose !== undefined) return containerEngineRequest(endpoint, body, guard, compose)
  const bin = await getEngineBin()
  // A schema goes only to an engine that can read it: one older than this CLI needs is refused by
  // asking it (decision D3; once per binary), and one without identity or generated columns, or
  // without private channels, would push the rest and say nothing. Imported here, as the gate imports this.
  if (body["ast"] !== undefined) {
    const { assertSupported, binaryCapabilities, schemaFeatureNeeds } = await import("./engine-ownership-gate.js")
    assertSupported(binaryCapabilities(bin), schemaFeatureNeeds(body["ast"]))
  }
  return readEngineResult(endpoint, await spawnEngineHere(bin, endpoint, body), guard)
}

/**
 * Run the binary for one request, in a directory of the request's own, removed with everything in
 * it whatever fails: a write, building the arguments, or the spawn itself.
 */
async function spawnEngineHere(bin: string, endpoint: string, body: Record<string, unknown>): Promise<CapturedRun> {
  const tmpDir = engineTempDir()
  try {
    const files = writeRequestFiles(tmpDir, body)
    const args = endpointToArgs(endpoint, body, files)
    // Awaited here, so the request's files outlive the run that reads them.
    return await runCaptured(bin, args, { cwd: process.cwd(), env: engineEnv(body) })
  } finally {
    try { rmSync(tmpDir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

/**
 * `/push` from the project at `cwd`, with its audit trail (who pushed, through what, from where)
 * for an engine that records it: the binary here, or the project's engine image with `compose`.
 * Every push the CLI runs an engine for goes through here, so each one says who it is from.
 */
export async function enginePush<T>(
  cwd: string,
  body: Record<string, unknown>,
  guard: Guard<T>,
  compose?: ComposeEngine,
): Promise<T> {
  const capabilities = compose?.capabilities ?? (async () => {
    const { binaryCapabilities } = await import("./engine-ownership-gate.js")
    return binaryCapabilities(await getEngineBin())
  })
  const audit = await auditWhenSupported(cwd, capabilities)
  return engineRequest("/push", { ...body, ...audit }, guard, compose)
}

/**
 * The project's own engine image, run in its compose stack, for a docker project with no
 * `overrides.engine`. Push has always run there; adopt, doctor, type generation and the admin config
 * ran the host binary instead (the pin, else whatever was cached), so one project could be pushed by
 * one engine and adopted by another that did not know the flags (A5-N2, A5-N3).
 */
export interface ComposeEngine {
  target: ComposeEngineTarget
  /** The database as the container reaches it, given to the engine as `DATABASE_URL`. */
  databaseUrl: string
  /** What the engine image supports, asked once. */
  capabilities: () => Promise<Capabilities>
}

/**
 * The engine image with no stack behind it: no compose file, project name or database. It runs the
 * {@link DATABASE_FREE_ENDPOINTS} only, so generating writes no stack files.
 */
export interface ImageEngine {
  target: EngineImageTarget
}

/** An engine run in a container: in the project's stack, or its image alone. */
export type ContainerEngine = ComposeEngine | ImageEngine

/** Subcommands that read only their input, so the run need not start the database. */
const DATABASE_FREE_ENDPOINTS = new Set(["/generate", "/admin", "/parse"])

/**
 * `engineRequest` in a container engine. The request files go in a directory of their own
 * under `.supatype`, which the engine service mounts at `/project`, and are removed afterwards; like
 * the host path, they never hold the database URL.
 */
async function containerEngineRequest<T>(
  endpoint: string,
  body: Record<string, unknown>,
  guard: Guard<T>,
  compose: ContainerEngine,
): Promise<T> {
  const { cwd } = compose.target
  const supatypeDir = join(cwd, ".supatype")
  mkdirSync(supatypeDir, { recursive: true })
  const hostDir = mkdtempSync(join(supatypeDir, "engine-"))
  let result: EngineRunResult
  try {
    const files = inContainer(writeRequestFiles(hostDir, body), cwd)
    result = await runInImage(compose, endpoint, endpointToArgs(endpoint, body, files))
  } finally {
    rmSync(hostDir, { recursive: true, force: true })
  }
  return readEngineResult(endpoint, result, guard)
}

/** One run in the project's stack, or in the image alone when there is no stack behind it. */
function runInImage(engine: ContainerEngine, endpoint: string, args: readonly string[]): Promise<DockerAnswer> {
  const databaseFree = DATABASE_FREE_ENDPOINTS.has(endpoint)
  if ("databaseUrl" in engine) {
    return spawnComposeEngine(engine.target, args, {
      runFlags: databaseFree ? ["-T", "--no-deps"] : ["-T"],
      secrets: { DATABASE_URL: engine.databaseUrl },
    })
  }
  if (!databaseFree) throw new Error(`Engine ${endpoint} needs the database, which the engine image alone does not reach`)
  return spawnEngineImage(engine.target, args)
}

/** The request's files as the engine container sees them, under the project mount. */
function inContainer(files: RequestFiles, cwd: string): RequestFiles {
  const map = (path: string): string => `${ENGINE_SERVICE.projectDir}/${toPosixPath(relative(cwd, path))}`
  return {
    reqFile: map(files.reqFile),
    ...(files.gzPath !== undefined && { gzPath: map(files.gzPath) }),
    ...(files.manifestPath !== undefined && { manifestPath: map(files.manifestPath) }),
    ...(files.irPaths !== undefined && { irPaths: files.irPaths.map(map) }),
  }
}

/**
 * The engine's environment. The database URL carries the password, so it goes to the engine as
 * `DATABASE_URL`, which every subcommand that connects reads, rather than `--database-url`, where
 * any local user could read it from the process list. A request without one sets it empty, as
 * `--database-url ""` did, so the engine never falls back to a URL from the caller's shell.
 */
function engineEnv(body: Record<string, unknown>): NodeJS.ProcessEnv {
  const url = body["database_url"]
  return { ...process.env, DATABASE_URL: typeof url === "string" ? url : "" }
}

/** Turn the engine's exit status and stdout into the request's answer, or throw its error. */
/** What an engine run answered, from the binary here or from a compose container. */
type EngineRunResult = Pick<CapturedRun, "status" | "stdout" | "stderr">

function readEngineResult<T>(endpoint: string, result: EngineRunResult, guard: Guard<T>): T {
  throwEngineFailure(endpoint, result)
  const answer = engineAnswer(result.stdout ?? "")
  if (!guard(answer)) {
    throw new EngineError(`Engine ${endpoint} answered in a shape this CLI cannot read`, endpoint, result.status, result.stdout ?? "")
  }
  return answer
}

/** Throw the engine's error when it failed, unless the failure is itself the answer. */
function throwEngineFailure(endpoint: string, result: EngineRunResult): void {
  // A failed seed is an answer, not a crash.
  //
  // `engine seed` exits 1 when the seed itself failed and prints the result document on
  // stdout: which file, what it wrote before it stopped, and the error in the schema's own
  // terms. Treating a non-zero exit as "no output" threw all of that away and reported
  // `Engine /seed failed (exit 1): (no output)`, which is worse than the raw Postgres error
  // it replaced. Anything without a document to read still throws.
  const reportsFailureAsData = endpoint === "/seed" && (result.stdout?.trim().length ?? 0) > 0

  if (result.status !== 0 && !reportsFailureAsData) {
    // Another writer holds the engine's lock: the engine's own sentence, without the exit code and
    // the log lines around it, since nothing is wrong and the answer is to try again.
    const busy = engineBusyMessage(result.stdout ?? "", result.stderr ?? "")
    if (busy !== undefined) {
      throw new EngineError(busy, endpoint, result.status, result.stdout ?? "", ENGINE_BUSY)
    }
    const stderr = result.stderr?.trim() || "(no output)"
    throw new EngineError(
      `Engine ${endpoint} failed (exit ${result.status}): ${stderr}`,
      endpoint,
      result.status,
      result.stdout ?? "",
    )
  }

}

/** What the engine printed: its JSON, `{}` for nothing, or `{ message }` for text. */
function engineAnswer(stdout: string): unknown {
  // Some subcommands print nothing on success.
  if (!stdout.trim()) return {}
  try {
    return JSON.parse(stdout)
  } catch {
    return { message: stdout.trim() }
  }
}

/**
 * The engine's sentence when it refused because another writer holds its lock,
 * or undefined for any other failure. From a JSON refusal on stdout when the engine prints one,
 * else its error line on stderr. Exported for its tests.
 */
export function engineBusyMessage(stdout: string, stderr: string): string | undefined {
  const refusal = findJsonLine(stdout, (value) => value["reason"] === ENGINE_BUSY)
  if (refusal !== undefined) {
    const said = typeof refusal["message"] === "string" ? refusal["message"] : refusal["error"]
    return typeof said === "string" && said.trim() !== "" ? said.trim() : busySentence(stderr)
  }
  return ENGINE_BUSY_WORDING.test(stderr) ? busySentence(stderr) : undefined
}

/**
 * `err` with the sentence of the refusal the engine printed on its stdout (`{"status":"refused",
 * "reason":..., "message":...}`) as its message and the refusal's reason, in place of the exit
 * status and the whole of stderr. Any other error is returned as it was.
 */
export function asTheEngineRefused(err: unknown): unknown {
  if (!(err instanceof EngineError)) return err
  const line = findJsonLine(err.stdout, (value) => value["status"] === "refused" && typeof value["reason"] === "string")
  const said = line?.["message"]
  const reason = line?.["reason"]
  if (typeof said !== "string" || said.trim() === "" || typeof reason !== "string") return err
  return new EngineError(said.trim(), err.endpoint, err.exitCode, err.stdout, reason)
}

function busySentence(stderr: string): string {
  const sentence =
    engineBusySentence(stderr) ?? "another push, adopt, rebaseline or rollback is running on this database; try again. Nothing was applied."
  return sentence.charAt(0).toUpperCase() + sentence.slice(1)
}

// ---------------------------------------------------------------------------
// Request files
// ---------------------------------------------------------------------------

/** The files one request hands the engine, named on its command line. */
interface RequestFiles {
  reqFile: string
  gzPath?: string
  manifestPath?: string
  irPaths?: string[]
}

/**
 * A new directory for one request's files, private to this user.
 *
 * A request can hold `database_url`, credentials included, and the directory is in the shared
 * system temp directory. A fixed name there can be created first by another user, world-writable
 * or as a link to a directory they own, and `mkdir` with `recursive` accepts it as it is. So each
 * request makes its own with `mkdtemp`, which picks an unused random name, never follows a link,
 * and creates it 0700. On Windows the mode bits are mostly ignored and the user's temp directory
 * is already private.
 */
function engineTempDir(): string {
  return mkdtempSync(join(tmpdir(), "supatype-engine-"))
}

/** Write the request and every file it refers to into `dir`, and say where each went. */
function writeRequestFiles(dir: string, body: Record<string, unknown>): RequestFiles {
  const reqFile = join(dir, "request.json")
  // Without an AST the body is the request, less the connection string: that goes to the engine
  // on its own and has no reason to be on disk.
  const inputPayload = body["ast"] !== undefined ? body["ast"] : withoutDatabaseUrl(body)
  writeRequestFile(reqFile, JSON.stringify(inputPayload))

  const files: RequestFiles = { reqFile }
  if (typeof body["schema_sources_gz_base64"] === "string") {
    files.gzPath = join(dir, "sources.gz")
    writeRequestFile(files.gzPath, Buffer.from(body["schema_sources_gz_base64"], "base64"))
  }
  // One file per seed document. The engine takes `--ir` once per document rather than one
  // combined blob, so a failure can name the file it was in.
  const documents = body["ir_documents"]
  if (Array.isArray(documents) && documents.length > 0) {
    files.irPaths = documents.map((document: unknown, index) => {
      const irPath = join(dir, `ir-${index}.json`)
      writeRequestFile(irPath, typeof document === "string" ? document : JSON.stringify(document))
      return irPath
    })
  }
  if (body["schema_sources_manifest"] !== undefined) {
    files.manifestPath = join(dir, "manifest.json")
    writeRequestFile(files.manifestPath, JSON.stringify(body["schema_sources_manifest"]))
  }
  return files
}

function withoutDatabaseUrl(body: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([key]) => key !== "database_url"))
}

/**
 * Write one request file, readable by this user only. `wx` creates the file or fails, so nothing
 * already at the name is ever written through.
 */
function writeRequestFile(path: string, data: string | Buffer): void {
  writeFileSync(path, data, { mode: 0o600, flag: "wx" })
}

// ---------------------------------------------------------------------------
// Endpoint → CLI args mapping
// ---------------------------------------------------------------------------

/** `flag` once per string in `values`, which a request body carries as a list (or not at all). */
function repeated(values: unknown, flag: string): string[] {
  if (!Array.isArray(values)) return []
  return values.filter((v): v is string => typeof v === "string").flatMap((v) => [flag, v])
}

/**
 * The drifted objects a rebaseline's preview showed, each as its own `--key`. The binary reads no
 * `--key` at all as "record whatever drift there is", so an empty list, which over HTTP means
 * "nothing was shown", cannot be sent and is refused here.
 */
function rebaselineKeys(keys: unknown): string[] {
  if (Array.isArray(keys) && keys.length === 0) {
    throw new Error("a rebaseline's keys names no object; the engine binary would record every drifted object")
  }
  return repeated(keys, "--key")
}

/** A string the request body carries under `key`, or undefined when it carries none. */
function stringField(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key]
  return typeof value === "string" ? value : undefined
}

/** The engine binary's arguments for an endpoint and its request body. Exported for its tests. */
export function endpointToArgs(
  endpoint: string,
  body: Record<string, unknown>,
  files: RequestFiles,
): string[] {
  const { reqFile } = files
  const schema = stringField(body, "schema") ?? "public"
  const force = body["force"] ? ["--force"] : []
  // Plan 3.5: put back access changed outside Supatype. The CLI sets it only after a person said
  // yes to the difference, or when `--overwrite-drift` was passed.
  const overwriteDrift = body["overwrite_drift"] === true ? ["--overwrite-drift"] : []
  // `push --run-hooks`: the push's data migrations fire after-hooks rather than being marked skipped.
  const runHooks = body["run_hooks"] === true ? ["--run-hooks"] : []

  // The history the push was planned on: refused, once the engine holds its lock, if it has moved.
  const expected = stringField(body, "expect_latest")
  const expectation = [
    ...(expected === undefined ? [] : ["--expect-latest", expected]),
    ...(body["expect_no_migrations"] === true ? ["--expect-no-migrations"] : []),
  ]

  switch (endpoint) {
    case "/diff":
      return ["diff", "--input", reqFile, "--schema", schema]

    case "/push": {
      const sourceArgs: string[] = []
      if (files.gzPath) sourceArgs.push("--schema-sources-gz", files.gzPath)
      if (files.manifestPath) sourceArgs.push("--schema-sources-manifest", files.manifestPath)
      return [
        "push",
        "--input",
        reqFile,
        "--schema",
        schema,
        ...force,
        // Always: the binary's stdin is a pipe nobody writes to, so a question it asked would read
        // nothing and abort. The CLI asks the person, and sends `force` only after a yes.
        "--non-interactive",
        ...overwriteDrift,
        ...runHooks,
        ...expectation,
        ...sourceArgs,
        // Only in a body `enginePush` built for an engine that records them.
        ...auditFlags(body),
      ]
    }

    case "/rollback":
      return ["rollback", "--schema", schema]

    case "/parse":
      return ["parse", "--input", reqFile]

    case "/generate": {
      const lang = stringField(body, "lang") ?? "typescript"
      const artifact = stringField(body, "artifact") ?? "types"
      return ["generate", "--input", reqFile, "--lang", lang, "--artifact", artifact]
    }

    case "/seed": {
      // `--status` reads the ledger and needs no schema, so it does not take `--input`:
      // passing one would make the command fail on a project whose schema has moved on.
      if (body["status"] === true) {
        return ["seed", "--status"]
      }
      const documents = (files.irPaths ?? []).flatMap((path) => ["--ir", path])
      const environment =
        typeof body["environment"] === "string" ? ["--environment", body["environment"]] : []
      return [
        "seed",
        "--input",
        reqFile,
        ...documents,
        "--schema",
        schema,
        ...environment,
        ...(body["atomic"] === true ? ["--atomic"] : []),
        ...(body["run_once"] === true ? ["--run-once"] : []),
      ]
    }

    case "/introspect":
      return ["introspect", "--schema", schema]

    case "/doctor": {
      const strict = body["strict"] ? ["--strict"] : []
      const rebaseline = body["rebaseline"] ? ["--rebaseline"] : []
      // Rebaseline access drift too; only ever sent alongside --rebaseline. Not --overwrite-drift,
      // which the engine takes on push alone.
      const acceptAccessDrift =
        body["rebaseline"] && body["accept_access_drift"] === true ? ["--accept-access-drift"] : []
      return [
        "doctor",
        "--input",
        reqFile,
        "--schema",
        schema,
        ...strict,
        ...rebaseline,
        ...acceptAccessDrift,
        ...(body["rebaseline"] ? rebaselineKeys(body["keys"]) : []),
      ]
    }

    case "/adopt": {
      const yes = body["yes"] ? ["--yes"] : []
      const keys = repeated(body["keys"], "--key")
      // No `--key` at all is "adopt every conflict" to the binary, so an empty list, which over
      // HTTP is "adopt none", is `--adopt-none` here.
      if (Array.isArray(body["keys"]) && keys.length === 0) keys.push("--adopt-none")
      const objects = [...repeated(body["release"], "--release"), ...repeated(body["reclaim"], "--reclaim"), ...keys]
      return ["adopt", "--input", reqFile, "--schema", schema, ...yes, ...objects]
    }

    case "/admin":
      return ["admin", "--input", reqFile]

    // The SQL a push would apply. Plain, it takes no lock an application waits on and records
    // nothing; `--record` rehearses the push, under its locks, so the file records it too (IN-A).
    case "/migrate": {
      const record = body["record"] === true ? ["--record"] : []
      return ["migrate", "--input", reqFile, "--schema", schema, ...force, ...record]
    }

    default:
      if (endpoint === "/migrations" || endpoint.startsWith("/migrations")) {
        const action = stringField(body, "action") ?? "list"
        if (action === "rollback") {
          return ["rollback", "--schema", schema]
        }
        const name = stringField(body, "name")
        if (name) {
          return ["migrations", "--name", name]
        }
        return ["migrations"]
      }
      return [endpoint.replace(/^\//, ""), "--input", reqFile]
  }
}

export type { RenameCandidate }
