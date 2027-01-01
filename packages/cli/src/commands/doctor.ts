import { Option, type Command } from "commander"
import { loadConfig, loadSchemaAst } from "../config.js"
import { withPublishing } from "../model-versioning.js"
import { error, info, plain } from "../ui/messages.js"
import { askConsent } from "../ui/confirm.js"
import { isAccessKind } from "../diff-output.js"
import { hooksPathFromProject, schemaPathFromProject, serviceRoleRoutes } from "../project-config.js"
import { requireTargetFeatures, schemaCommandTarget, targetSchemaDoctor, schemaPgSchema } from "../resolve-target.js"
import type { DoctorItem } from "../engine-client.js"
import { hooksReport, type HooksReport } from "../model-hooks.js"
import { checkServiceRoleRoutes, type ServiceRoleProblems } from "../service-role-check.js"
import { addRetiredNoCacheOption, warnIfRetiredNoCache } from "../retired-no-cache.js"
import { adoptionKey } from "../adopt-walkthrough.js"
import { REBASELINE_KEYS_NEED } from "../engine-ownership-gate.js"
import { explainingRefusal } from "../push-refusal.js"
import { loadProjectLink } from "../link.js"
import { isAfterHookEvent } from "@supatype/schema-extract/hook-columns"
import type { CheckResult } from "../db-preflight.js"
import { afterHooksHealthLines, DB_CHECK_HINT, readAfterHooksHealth, type AfterHooksHealth } from "../after-hooks-health.js"
import { errorMessage } from "../error-message.js"
import { siteRebuildLines, siteRebuildReport } from "../site-rebuild-config.js"
import { projectEnvironment } from "../env-file.js"
import type { SupatypeProjectConfig } from "../config.js"

/**
 * The engine's reconcile, sorted for an operator. The optional categories arrived with the
 * managed-object ledger, so an older engine omits them; `rebaselined` is only there after
 * `--rebaseline`.
 */
export interface DoctorReport {
  missing: DoctorItem[]
  staleManaged: DoctorItem[]
  unmanagedDrift: DoctorItem[]
  drifted?: DoctorItem[]
  conflicting?: DoctorItem[]
  released?: DoctorItem[]
  /**
   * Supatype's own objects from an earlier engine that no ledger row records yet: the next push
   * records them with the schema's definition. The engine counts them in `blocking` as it sees fit.
   */
  claimed?: DoctorItem[]
  /**
   * A foreign key or check of Supatype's added `NOT VALID` and not validated yet, or an index a
   * concurrent build left INVALID (IN-C 2): the next push finishes it.
   */
  pending?: DoctorItem[]
  rebaselined?: DoctorItem[]
  /**
   * Access drift `--rebaseline` did not record because `--accept-access-drift` was not given. Still
   * listed under `drifted`.
   */
  rebaselineRefused?: DoctorItem[]
  /** Whether a push would change or refuse something: the engine's own `--strict` rule. */
  blocking?: boolean
}

type Category = Exclude<keyof DoctorReport, "blocking">

/** Each category, its heading, and its word in the summary line, in the order they print. */
const SECTIONS: ReadonlyArray<{ key: Category; title: string; summary: string }> = [
  { key: "missing", title: "Missing (declared, not in the database)", summary: "missing" },
  { key: "drifted", title: "Drifted (changed outside Supatype)", summary: "drifted" },
  { key: "staleManaged", title: "Stale managed (Supatype's, no longer declared)", summary: "stale managed" },
  { key: "conflicting", title: "Conflicting (a declared name held by someone else)", summary: "conflicting" },
  { key: "unmanagedDrift", title: "Unmanaged (not Supatype's, left in place)", summary: "unmanaged" },
  { key: "released", title: "Released (left alone after `adopt --release`)", summary: "released" },
  {
    key: "claimed",
    title: "Claimed (Supatype's own from an earlier engine; will be recorded on the next push)",
    summary: "claimed",
  },
  {
    key: "pending",
    title: "Pending (added online and not finished yet; the next push finishes it)",
    summary: "pending",
  },
  { key: "rebaselined", title: "Rebaselined (recorded as they are now)", summary: "rebaselined" },
  {
    key: "rebaselineRefused",
    title: "Not rebaselined (access changed outside Supatype; pass --accept-access-drift to record it)",
    summary: "not rebaselined",
  },
]

/**
 * What `--strict` fails on, for an engine from before it said so itself (`blocking`): what a push
 * would change or refuse.
 */
const STRICT_BEFORE_BLOCKING: ReadonlySet<Category> = new Set([
  "missing",
  "staleManaged",
  "drifted",
  "conflicting",
])

const itemsOf = (report: DoctorReport, key: Category): DoctorItem[] => report[key] ?? []

export function hasStrictIssues(report: DoctorReport): boolean {
  return report.blocking ?? [...STRICT_BEFORE_BLOCKING].some((key) => itemsOf(report, key).length > 0)
}

/** Exported for tests: the label form is easy to get subtly wrong per item kind. */
export function printSection(title: string, items: DoctorItem[]): void {
  if (items.length === 0) return
  plain(`\n${title} (${items.length}):\n`)
  for (const item of items) {
    const fields = item.fields.length > 0 ? ` (${item.fields.join(", ")})` : ""
    // A table's `name` *is* its table, so the usual `table.name` form renders "widget.widget".
    const label = item.table === item.name ? item.name : `${item.table}.${item.name}`
    plain(`  • ${label}${fields}`)
    plain(`    ${item.message}`)
    if (item.recorded !== undefined) plain(`    recorded: ${item.recorded}`)
    if (item.live !== undefined) plain(`    live:     ${item.live}`)
  }
}

/** Every section, then one summary line. Exported for tests. */
export function printReport(report: DoctorReport): void {
  for (const { key, title } of SECTIONS) printSection(title, itemsOf(report, key))
  const counts = SECTIONS.map(({ key, summary }) => ({ n: itemsOf(report, key).length, summary }))
  if (counts.every(({ n }) => n === 0)) {
    info("No drift detected.")
    return
  }
  const parts = counts.filter(({ n }) => n > 0).map(({ n, summary }) => `${n} ${summary}`)
  plain(`\nSummary: ${parts.join(", ")}`)
}

/**
 * What `doctor --rebaseline` would record, from a report taken without it: every drifted object,
 * except access drift (policies, grants, labels, RLS) unless `--accept-access-drift` says to take a hand
 * edit to who may read or write as Supatype's too. Exported for tests.
 */
export function rebaselinePlan(
  report: DoctorReport,
  acceptAccessDrift: boolean,
): { record: DoctorItem[]; kept: DoctorItem[] } {
  const drifted = report.drifted ?? []
  if (acceptAccessDrift) return { record: drifted, kept: [] }
  return {
    record: drifted.filter((item) => !isAccessKind(item.kind)),
    kept: drifted.filter((item) => isAccessKind(item.kind)),
  }
}

/** The preview a person approves before a rebaseline. Exported for tests. */
export function printRebaselinePlan(plan: { record: DoctorItem[]; kept: DoctorItem[] }): void {
  printSection("Rebaseline will record these as they are now, changing no object", plan.record)
  printSection(
    "Left drifted: access changed outside Supatype (pass --accept-access-drift to record these too)",
    plan.kept,
  )
}

interface DoctorOptions {
  connection?: string
  env?: string
  strict?: boolean
  rebaseline?: boolean
  acceptAccessDrift?: boolean
  /** Retired on doctor: it is push's flag. Kept only to point at `--accept-access-drift`. */
  overwriteDrift?: boolean
  yes?: boolean
  cache?: boolean
  direct?: boolean
}

export function registerDoctor(program: Command): void {
  const command = program
    .command("doctor")
    .description("Report schema drift between schema/index.ts and the live database")
    .option("--connection <url>", "Database connection URL (overrides config)")
    .option("--env <name>", "Target environment when linked")
    .option("--strict", "Exit non-zero when a push would change or refuse something")
    .option(
      "--rebaseline",
      "Record drifted objects as they are now, changing no object (after a Postgres upgrade, or to keep a hand edit until the schema changes it); shows them and asks first",
    )
    .option(
      "--accept-access-drift",
      "With --rebaseline, also record policies, grants, labels and RLS changed outside Supatype",
    )
    // Renamed: `--overwrite-drift` puts Supatype's definitions back on push, the opposite of what a
    // rebaseline does. Still parsed, so it can say so rather than "unknown option".
    .addOption(new Option("--overwrite-drift").hideHelp())
    .option("--yes", "Rebaseline without asking")
    .option("--direct", "Use local engine subprocess")
  addRetiredNoCacheOption(command).action(doctor)
}

/** Exit 1 on a flag doctor no longer takes, or one that means nothing without `--rebaseline`. */
function refuseMisusedFlags(opts: DoctorOptions): void {
  if (opts.overwriteDrift === true) {
    error(
      "doctor no longer takes --overwrite-drift. To record access changed outside Supatype as the baseline, run: " +
        "supatype doctor --rebaseline --accept-access-drift",
    )
    process.exit(1)
  }
  if (opts.acceptAccessDrift === true && opts.rebaseline !== true) {
    error("doctor --accept-access-drift only applies with --rebaseline")
    process.exit(1)
  }
}

async function doctor(opts: DoctorOptions): Promise<void> {
  warnIfRetiredNoCache(opts)
  refuseMisusedFlags(opts)
  const cwd = process.cwd()
  const config = loadConfig(cwd)
  const pgSchema = schemaPgSchema(cwd)
  const rebaseline = opts.rebaseline === true
  const acceptAccessDrift = opts.acceptAccessDrift === true

  info("Loading schema...")
  // As push sends it: the engine refuses a versioned schema that carries no publishing config.
  const ast = withPublishing(loadSchemaAst(schemaPathFromProject(config, cwd), cwd), config)

  const target = await schemaCommandTarget(cwd, config, opts, "doctor")
  // Asked before the preview, so an engine that would record drift nobody was shown is refused
  // before anyone is asked to agree to it.
  await requireTargetFeatures(target, [
    ...(rebaseline ? [{ feature: "rebaseline", flag: "--rebaseline" } as const, REBASELINE_KEYS_NEED] : []),
    ...(acceptAccessDrift ? [{ feature: "accept_access_drift", flag: "--accept-access-drift" } as const] : []),
  ])
  const hooks = hooksReport(cwd, hooksPathFromProject(config, cwd), ast)
  // Started before the engine's reconcile so the two round trips overlap; it never rejects.
  const afterHooksSource = declaresAfterHook(hooks) ? probeAfterHooksSource(cwd, config, opts.connection) : undefined
  const preview = (await targetSchemaDoctor(target, ast, { schema: pgSchema })) as DoctorReport

  printHooks(hooks)
  if (afterHooksSource !== undefined) printAfterHooksSource(await afterHooksSource)
  printServiceRoleGrants(checkServiceRoleRoutes(config, cwd), serviceRoleRoutes(config, cwd))
  for (const line of siteRebuildLines(siteRebuildReport(ast, config, projectEnvironment(cwd)))) plain(line)

  let report: DoctorReport | undefined = preview
  if (rebaseline) {
    report = await runRebaseline(preview, {
      acceptAccessDrift,
      yes: opts.yes ?? false,
      apply: async (keys) =>
        (await targetSchemaDoctor(target, ast, { schema: pgSchema, rebaseline: true, acceptAccessDrift, keys })) as DoctorReport,
    })
  } else {
    printReport(preview)
  }
  if (report === undefined) return

  if (opts.strict && hasStrictIssues(report)) {
    process.exit(1)
  }
}

/** How a rebaseline is applied, and what the person agreed to up front. */
interface RebaselineSteps {
  acceptAccessDrift: boolean
  yes: boolean
  /** Record the drift, told the keys of every drifted object the preview showed. */
  apply: (keys: string[]) => Promise<DoctorReport>
}

/**
 * Plan 3.2: a rebaseline takes what the database holds as Supatype's from now on, so a person sees
 * each object first, and a hand edit to access is taken only with --accept-access-drift too. The
 * engine is sent every drifted object the preview listed, recorded or left drifted, and records
 * nothing if the drift is no longer those (C04). Prints the report it ends on and returns it, or
 * undefined when it could not ask (exit 1 set).
 */
async function runRebaseline(preview: DoctorReport, steps: RebaselineSteps): Promise<DoctorReport | undefined> {
  const plan = rebaselinePlan(preview, steps.acceptAccessDrift)
  if (plan.record.length === 0) {
    printReport(preview)
    // Access drift alone is still drift: say why it was not recorded and how it would be.
    printRebaselinePlan(plan)
    info("Nothing to rebaseline.")
    return preview
  }
  printRebaselinePlan(plan)
  const consent = await askConsent(`Record ${plan.record.length} object(s) as Supatype's baseline?`, steps.yes)
  if (consent === "needs-yes") {
    error("doctor --rebaseline needs --yes when not interactive")
    process.exitCode = 1
    return undefined
  }
  if (consent === "declined") {
    plain("Rebaseline cancelled. Nothing was recorded.")
    printReport(preview)
    return preview
  }
  const keys = (preview.drifted ?? []).map(adoptionKey)
  const command = `supatype doctor --rebaseline${steps.acceptAccessDrift ? " --accept-access-drift" : ""}`
  const report = await explainingRefusal(command, () => steps.apply(keys))
  printReport(report)
  return report
}

/**
 * Field validators, reported separately from hooks because the consequence differs.
 *
 * A hook that never fires is a step that did not happen. A validator that never fires would be a
 * field written unchecked, so the server refuses the write instead: these fields cannot be saved at
 * all until the function exists, and the line has to say that rather than imply a silent gap.
 */
function printFieldValidators(report: HooksReport): void {
  if (report.validators.length === 0) return

  plain(`\nField validators (${report.validators.length}):\n`)
  for (const entry of report.validators) {
    const broken = report.validatorsMissing.some(
      (m) => m.model === entry.model && m.field === entry.field,
    )
    plain(`  ${broken ? "✗" : "•"} ${entry.model}.${entry.field} → ${entry.function}`)
  }

  if (report.validatorsMissing.length > 0) {
    plain("\n  Those marked ✗ name a function that does not exist. An unreachable validator refuses")
    plain("  the write, so these fields cannot be saved until the function is created.")
    plain("  Create it with: supatype hooks new <name>")
  }
  if (report.validatorMapMissing) {
    plain("\n  .supatype/manifest.json carries no validator map, so no field is being checked.")
    plain("  Run: supatype push")
  }
}

/**
 * Whether declared hooks can actually run.
 *
 * Worth its own section because every failure here is silent: a hook whose function is missing, or a
 * stack with functions switched off, produces no error anywhere, the write just succeeds
 * unvalidated. Drift you cannot see is the thing doctor exists for.
 */
export function printHooks(report: HooksReport): void {
  printFieldValidators(report)
  if (report.declared.length === 0) return

  plain(`\nHooks (${report.declared.length}):\n`)
  for (const hook of report.declared) {
    const broken = report.missing.some(
      (m) => m.model === hook.model && m.event === hook.event,
    )
    plain(`  ${broken ? "✗" : "•"} ${hook.model}.${hook.event} → ${hook.function}`)
  }

  if (report.missing.length > 0) {
    plain("\n  Those marked ✗ name a function that does not exist, so they never fire.")
    plain("  Create it with: supatype hooks new <name>")
  }
  if (report.functionsDisabled) {
    plain("\n  Functions are switched off in .supatype/manifest.json (services.functions), every hook is inert.")
    plain("  Regenerate the stack config with: supatype self-host compose")
  }
  if (report.mapMissing) {
    plain("\n  .supatype/manifest.json carries no hook map, so the server has nothing to call.")
    plain("  Run: supatype push")
  }
}

/**
 * Where after-hooks read writes from: the running server's own answer, or failing that the database's
 * as `db check` says it, or why neither could be asked.
 */
export type AfterHooksProbe =
  | { readonly checked: true; readonly health: AfterHooksHealth }
  | { readonly checked: true; readonly source: CheckResult }
  | { readonly checked: false; readonly reason: string }

/** Whether the schema declares an after-hook, the only kind whose source depends on the database. */
export function declaresAfterHook(report: HooksReport): boolean {
  return report.declared.some((hook) => isAfterHookEvent(hook.event))
}

/**
 * Ask the project's running server, whose listener delivers the hooks, and only when no server
 * answers ask the database doctor can reach from here, the same probe `db check` runs. A linked
 * project's database is not this machine's to probe, so it is pointed at `db check` instead.
 */
export async function probeAfterHooksSource(
  cwd: string,
  config: SupatypeProjectConfig,
  connection: string | undefined,
): Promise<AfterHooksProbe> {
  try {
    // Inside the try: a link file that cannot be read is a reason to give, not a rejection, since
    // doctor awaits this only after its engine round trip.
    if (connection === undefined && loadProjectLink(cwd) !== null) {
      return { checked: false, reason: "this project is linked, and its database is not reachable from here" }
    }
    // Loaded here, not at the top: only a schema with an after-hook needs any of this.
    const { resolveHostDatabaseUrl } = await import("../host-database.js")
    const { projectStackUrl } = await import("../local-stack.js")
    const { dsn } = resolveHostDatabaseUrl(cwd, config, { connection, allowDerived: true })
    const stackUrl = projectStackUrl(cwd, config, dsn)
    const health = stackUrl === undefined ? undefined : await readAfterHooksHealth(stackUrl)
    if (health !== undefined) return { checked: true, health }
    const { afterHooksSourceCheck, logicalDecodingChecks } = await import("../db-preflight.js")
    return { checked: true, source: afterHooksSourceCheck(await logicalDecodingChecks(dsn)) }
  } catch (err) {
    return { checked: false, reason: errorMessage(err) }
  }
}

/**
 * Whether after-hooks run from the change log, which sees every writer, or fall back to the request
 * path, which sees only writes through the API. Nothing fails either way, so the difference is
 * invisible until a write made in SQL fires no hook: the kind of silence doctor is for. Without a
 * server's answer, worded as `db check` words it, from the same check.
 */
export function printAfterHooksSource(outcome: AfterHooksProbe): void {
  plain("\nAfter-hooks source:\n")
  if (!outcome.checked) {
    plain(`  Could not tell: ${outcome.reason}.`)
    plain("  Run: supatype db check --connection <url>")
    return
  }
  if ("health" in outcome) {
    for (const line of afterHooksHealthLines(outcome.health)) plain(line)
    return
  }
  const { severity, detail, impact } = outcome.source
  plain(`  ${severity === "pass" ? "•" : "✗"} ${detail}`)
  if (impact === undefined) return
  plain(`  ${impact}`)
  plain(DB_CHECK_HINT)
}

/**
 * Report which functions may see the service-role key, and which grants do nothing.
 *
 * Worth printing even when everything resolves: this is the list of functions that can read and write
 * past every access rule in the schema, and "which ones are those again?" should be answerable without
 * opening the config.
 */
export function printServiceRoleGrants(
  problems: ServiceRoleProblems,
  declared: readonly string[],
): void {
  if (declared.length === 0) return

  plain(`\nService-role grants (${declared.length}):\n`)
  const broken = new Set(problems.missing)
  for (const name of declared) {
    plain(`  ${broken.has(name) ? "✗" : "•"} ${name}`)
  }

  if (broken.size > 0) {
    plain("\n  Those marked ✗ match no function, so they grant nothing, the function reads no key.")
  }
  for (const warning of problems.warnings) plain(warning)
  plain("\n  These functions bypass every access rule in the schema. Anything not listed cannot.")
}
