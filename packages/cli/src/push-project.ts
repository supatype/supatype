/**
 * The data half of `push`, for the MCP server: it applies this project's schema and returns what
 * happened as data. It prints nothing of its own and asks nothing: stdout is the protocol while the
 * server runs, and a person is not at the other end to answer a prompt.
 *
 * What `supatype push` would ask a person is decided here by the call instead. A diff with a
 * destructive operation, and any push to a linked production environment, is refused unless the call
 * carries `confirmDestructive: true`; the refusal returns the diff and names the flag, so the agent
 * can show the human what it is about to do and ask. What the engine refuses (unmanaged tables,
 * access changed outside Supatype, a busy engine) comes back as a refusal too, with what to tell
 * the human, never as a prompt. The command's own behaviour is untouched.
 */
import type { ProjectDiff } from "./commands/diff.js"
import { diffProject, silentStep } from "./commands/diff.js"
import { syncFeatureHandlers } from "./feature-handlers.js"
import { assertPushPreflight, checkHooksQuietly, databaseGaps, finishAppliedPush, pushAst, pushConfig, pushRoute } from "./commands/push.js"
import { assertCloudAuthSettings } from "./auth-settings-push.js"
import type { DiffResult } from "./engine-client.js"
import type { DriftedObject } from "./diff-output.js"
import { destructiveLines } from "./destructive-consent.js"
import { classifyPushRefusal, explainRefusal, type PushRefusal } from "./push-refusal.js"
import { buildSchemaSourcesPayload } from "./schema-sources.js"
import { consentChanges, plannedChanges } from "./diff-output.js"
import { checkStalePush, expectationOf, readPushHistory, type PushHistory } from "./stale-push.js"
import { schemaPgSchema, targetSchemaPush, type DeployTarget } from "./resolve-target.js"

/** What a push call may say. */
export interface PushOptions {
  /** Target environment name when the project is linked. */
  env?: string | undefined
  /** Consent to a destructive diff, and to a push to a linked production environment. */
  confirmDestructive?: boolean | undefined
}

/** What applying did, beyond the plan: the engine's message, and whether a step after the schema failed. */
export interface AppliedPush {
  message?: string
  stepFailed: boolean
}

/** The plan, with the target's migrations as they were before it was read. */
export type PlannedPush = ProjectDiff & { history?: PushHistory }

/** The two things a push does that a test (or another front end) may replace. */
export interface PushDeps {
  /** The checks and the diff, read-only. */
  diff: (cwd: string, opts: { env?: string }) => Promise<PlannedPush>
  /** Applies the plan `diff` read; `force` is set only when the call confirmed. */
  apply: (project: PlannedPush, run: { force: boolean; env?: string }) => Promise<AppliedPush>
}

/** The flag a refusal names, so the agent can show the human the plan and ask. */
export const CONFIRM_FLAG = "confirmDestructive"

export type PushRefusalReason =
  | "destructive"
  | "needs-consent"
  | "production"
  | "unmanaged-tables"
  | "typed-primary-key"
  | "security-drift"
  | "engine-busy"
  | "database-not-ready"
  | "stale-branch"
  | "database-moved"

/**
 * A direct connection to a database this project does not run, missing what Supatype needs. The
 * command prints the same lines and stops; here they come back as a refusal the agent can relay.
 */
export class DatabaseNotReady extends Error {
  constructor(readonly gaps: string[]) {
    super("This database is missing what Supatype needs.")
    this.name = "DatabaseNotReady"
  }
}

/** The target's newest push has schema changes this branch does not, which this push would undo. */
export class StaleBranch extends Error {
  constructor(message: string) {
    super(message)
    this.name = "StaleBranch"
  }
}

export interface PlanFacts {
  target: { mode: string; environment: string }
  operations: DiffResult["operations"]
  warnings: string[]
  /** Whether any operation is destructive. */
  destructive: boolean
  /** What else needs the user's say, one line each: rows filled with a placeholder, a large table locked. */
  needsConsent: string[]
}

export type PushOutcome =
  | ({ status: "applied"; message?: string; stepFailed: boolean } & PlanFacts)
  | ({
      status: "refused"
      reason: PushRefusalReason
      message: string
      /** Set when the refusal is lifted by passing this flag on the call. */
      flag?: typeof CONFIRM_FLAG
      tables?: string[]
      objects?: DriftedObject[]
      /** What the database is missing, one line each, for a `database-not-ready` refusal. */
      gaps?: string[]
    } & PlanFacts)

/** Whether the plan loses data or needs a person's say (a drop, a danger, a conflict), which a push refuses without consent. */
export function hasDestructiveOperation(diff: Pick<DiffResult, "operations" | "reconcile">): boolean {
  return destructiveLines(diff).length > 0
}

/**
 * Whether a target is a production environment. The CLI has no production flag of its own: the
 * environment a linked project deploys to by default is named `production`, so a linked Cloud or
 * self-host environment with that name is production. The local stack and a direct database are not.
 */
export function isProductionTarget(target: { mode: string; environment: string }): boolean {
  return (target.mode === "cloud" || target.mode === "self-host") && target.environment.toLowerCase() === "production"
}

export function planFacts(project: ProjectDiff): PlanFacts {
  const { diff, target } = project
  return {
    target: { mode: target.mode, environment: target.environment },
    operations: diff.operations,
    warnings: diff.warnings ?? [],
    destructive: hasDestructiveOperation(diff),
    needsConsent: consentChanges(diff).map((change) => change.label),
  }
}

/** The refusal for a plan that needs the flag, or undefined when it needs none. */
function needsConfirmation(plan: PlanFacts): PushOutcome | undefined {
  const production = isProductionTarget(plan.target)
  const consent = plan.needsConsent.length > 0
  if (!production && !plan.destructive && !consent) return undefined
  const where = `the linked production environment (${plan.target.environment})`
  const whats = [
    ...(plan.destructive ? ["includes destructive operations that drop data"] : []),
    ...(consent ? [`needs the user's agreement (${plan.needsConsent.join("; ")})`] : []),
  ]
  const what = whats.length > 0 ? whats.join(" and ") : "changes the live schema"
  const reason = production ? "production" : plan.destructive ? "destructive" : "needs-consent"
  const message =
    `Nothing was applied: this push ${production ? `goes to ${where} and ` : ""}${what}. ` +
    `Show the operations to the user and, only if they agree, call push again with ${CONFIRM_FLAG}: true.`
  return { status: "refused", reason, message, flag: CONFIRM_FLAG, ...plan }
}

/** What an engine refusal says to an agent: its reason and message, and what else it carries. */
interface RefusalNote {
  reason: PushRefusalReason
  message: string
  extra?: { flag?: typeof CONFIRM_FLAG; tables?: string[]; objects?: DriftedObject[] }
}

const NOTHING_APPLIED = "Nothing was applied: "

/** The note for an engine refusal an agent can relay, or undefined for one a person has to look at in a terminal. */
function refusalNote(refusal: PushRefusal): RefusalNote | undefined {
  switch (refusal.kind) {
    case "unmanaged-tables":
      return {
        reason: "unmanaged-tables",
        message:
          `${NOTHING_APPLIED}the schema declares models for tables Supatype does not manage (${refusal.tables.join(", ")}). ` +
          "Tell the user to run `supatype push` in a terminal, which offers to adopt them.",
        extra: { tables: refusal.tables },
      }
    case "typed-primary-key":
      return {
        reason: "typed-primary-key",
        message: `${explainRefusal(refusal, { command: "supatype push" }).headline} Tell the user: only they can change the schema.`,
      }
    case "security-drift":
      return {
        reason: "security-drift",
        message:
          `${NOTHING_APPLIED}${refusal.objects.length} object(s) that decide who may read or write were changed outside Supatype. ` +
          "Tell the user to run `supatype push` in a terminal to review them, or `supatype push --overwrite-drift` to put Supatype's definitions back.",
        extra: { objects: refusal.objects },
      }
    case "engine-busy":
      return { reason: "engine-busy", message: `${NOTHING_APPLIED}the engine is busy with another push. Try again shortly.` }
    case "database-moved":
      return {
        reason: "database-moved",
        message: `${NOTHING_APPLIED}another push changed the schema in the database after this one was planned. Read the diff again before pushing.`,
      }
    case "destructive":
      return {
        reason: "destructive",
        message: `${NOTHING_APPLIED}the engine refused ${refusal.count} destructive operation(s). Call push again with ${CONFIRM_FLAG}: true once the user agrees.`,
        extra: { flag: CONFIRM_FLAG },
      }
    case "backfill":
      return {
        reason: "needs-consent",
        message: `${NOTHING_APPLIED}${refusal.count} added column(s) would fill existing rows with a placeholder value. Call push again with ${CONFIRM_FLAG}: true once the user agrees.`,
        extra: { flag: CONFIRM_FLAG },
      }
    case "widen-access":
      return {
        reason: "needs-consent",
        message: `${NOTHING_APPLIED}${refusal.count} change(s) would let a role do more on tables that exist. Call push again with ${CONFIRM_FLAG}: true once the user agrees.`,
        extra: { flag: CONFIRM_FLAG },
      }
    default:
      return undefined
  }
}

/** An engine refusal as an outcome carrying the plan, or undefined when it is not one an agent can relay. */
function engineRefusal(refusal: PushRefusal, plan: PlanFacts): PushOutcome | undefined {
  const note = refusalNote(refusal)
  if (note === undefined) return undefined
  return { status: "refused", reason: note.reason, message: note.message, ...note.extra, ...plan }
}

/** Applies the plan, turning a refusal an agent can relay into an outcome and rethrowing any other failure. */
async function applyOrRefuse(project: PlannedPush, run: Parameters<PushDeps["apply"]>[1], deps: PushDeps): Promise<PushOutcome> {
  const plan = planFacts(project)
  try {
    const applied = await deps.apply(project, run)
    return { status: "applied", ...(applied.message !== undefined && { message: applied.message }), stepFailed: applied.stepFailed, ...plan }
  } catch (err: unknown) {
    if (err instanceof DatabaseNotReady) {
      const message = `${NOTHING_APPLIED}this database is missing what Supatype needs. Show the user the gaps.`
      return { status: "refused", reason: "database-not-ready", message, gaps: err.gaps, ...plan }
    }
    if (err instanceof StaleBranch) return { status: "refused", reason: "stale-branch", message: err.message, ...plan }
    const refusal = classifyPushRefusal(err)
    const outcome = refusal === null ? undefined : engineRefusal(refusal, plan)
    if (outcome === undefined) throw err
    return outcome
  }
}

/**
 * `push` as data: reads the diff, refuses what needs consent the call did not give, otherwise
 * applies it. A failure that is not a refusal an agent can relay is thrown.
 */
export async function pushProject(cwd: string, opts: PushOptions, deps: PushDeps = defaultPushDeps): Promise<PushOutcome> {
  const env = opts.env === undefined ? {} : { env: opts.env }
  const project = await deps.diff(cwd, env)
  if (opts.confirmDestructive !== true) {
    const refusal = needsConfirmation(planFacts(project))
    if (refusal !== undefined) return refusal
  }
  return applyOrRefuse(project, { force: opts.confirmDestructive === true, ...env }, deps)
}

/** Fails a preflight check by throwing, where the command prints it and exits. */
function throwPreflight(message: string, hints: string[]): never {
  throw new Error([message, ...hints].join("\n"))
}

/** The checks `supatype push` makes of the project, then the diff, with every step silent. */
async function readDiff(cwd: string, opts: { env?: string }): Promise<PlannedPush> {
  const config = pushConfig(cwd, {})
  const ast = pushAst(cwd, config)
  // The checks look for them on disk, so they are written even when the push is then refused.
  syncFeatureHandlers(cwd, config, ast)
  assertPushPreflight(cwd, config, ast, throwPreflight)
  const route = pushRoute(cwd, config, opts)
  const history = route.kind === "target" ? await readPushHistory(config, route.target) : undefined
  return { ...(await diffProject(cwd, opts, silentStep)), ...(history !== undefined && { history }) }
}

/** The docker project's own compose engine applies; there is no control plane to ask. */
async function applyDocker(cwd: string, config: ProjectDiff["config"], force: boolean): Promise<AppliedPush> {
  const { composeAuditArgs, pushSchemaDocker } = await import("./dev-compose.js")
  const audit = await composeAuditArgs(cwd, config)
  const stepFailed = await pushSchemaDocker(cwd, config, { overwriteDrift: false, force, audit, runHooks: false, access: "quiet" })
  return { stepFailed }
}

/** A linked or local target applies through its engine, then runs the steps after the schema. */
async function applyToTarget(project: PlannedPush, target: DeployTarget, force: boolean): Promise<AppliedPush> {
  const { cwd, history } = project
  const config = pushConfig(cwd, {})
  const ast = pushAst(cwd, config)
  assertCloudAuthSettings(config, target)
  const stale = plannedChanges(project.diff).length > 0 ? await checkStalePush(cwd, config, target, history) : undefined
  if (stale?.kind === "stale") throw new StaleBranch(stale.message)
  const gaps = await databaseGaps(cwd, config, target, ast)
  if (gaps.length > 0) throw new DatabaseNotReady(gaps)
  // Before the schema: a hooks deploy the target would refuse stops the push, unapplied. Thrown, so
  // the tool answers with an error carrying the server's message.
  const { hooks, stop } = await checkHooksQuietly(cwd, config, target, ast)
  if (stop !== undefined) throw new Error(`${stop.headline} ${stop.hint}`)
  const result = await targetSchemaPush(target, ast, {
    cwd,
    force,
    schema: schemaPgSchema(cwd),
    schemaSources: buildSchemaSourcesPayload(cwd),
    overwriteDrift: false,
    runHooks: false,
    expect: expectationOf(history),
  })
  const stepFailed = await finishAppliedPush({ cwd, config, target, ast, ...(hooks !== undefined && { hooks }) }, result, project.diff.warnings ?? [], {})
  const { message } = result
  return { stepFailed, ...(message !== undefined && { message }) }
}

/** Applies as `supatype push` does, by the route it would take, and says what happened. */
async function applyProject(project: PlannedPush, run: { force: boolean; env?: string }): Promise<AppliedPush> {
  const { cwd } = project
  const config = pushConfig(cwd, {})
  const route = pushRoute(cwd, config, run.env === undefined ? {} : { env: run.env })
  // A step after the schema that fails sets the exit code for a command; here it is reported as data.
  const exitCode = process.exitCode
  try {
    return route.kind === "docker" ? await applyDocker(cwd, config, run.force) : await applyToTarget(project, route.target, run.force)
  } finally {
    process.exitCode = exitCode
  }
}

export const defaultPushDeps: PushDeps = { diff: readDiff, apply: applyProject }
