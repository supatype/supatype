import { withPublishing } from "../model-versioning.js"
import type { Command } from "commander"
import { requireLocalStack } from "../local-stack-guard.js"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { loadConfig, loadSchemaAst } from "../config.js"
import {
  validateModelHooks,
  validateModelValidators,
  writeHooksModule,
} from "../model-hooks.js"
import { mcpOverwriteRefusal } from "../mcp-last-push.js"
import { DEPLOY_MAPS } from "@supatype/shared"
import { deployMapsOf } from "@supatype/schema-extract/manifest-maps"
import { projectEnvironment } from "../env-file.js"
import { rowCacheChangeNote } from "../model-cache.js"
import { writeAppliedAstArtifacts } from "../applied-ast-artifacts.js"
import { syncFeatureHandlers } from "../feature-handlers.js"
import { reloadHooksWorker } from "../hooks-worker-reload.js"
import { adapterEntry, readHookUpload, type HookFailure } from "../hook-upload.js"
import { validateScheduleFunctions } from "../schedules-config.js"
import { validateQueueHandlers } from "../queue-handlers.js"
import { validateFunctionSettingsFunctions } from "@supatype/schema-extract/function-settings"
import { buildIntegrationMaps, integrationProblemLines, webhookSecretNamesFromMaps, type IntegrationDeployMaps, type ProjectMaps } from "../integrations/deploy-maps.js"
import { integrationHandlerNames } from "../integrations/handler-names.js"
import { pushIntegrationSecrets } from "../integrations/secrets-push.js"
import { emailSecretNamesFromMap } from "@supatype/schema-extract/model-emails"
import { warnEmailsNotSent } from "../integrations/emails-not-sent.js"
import { siteRebuildSecretNames } from "../site-rebuild-config.js"
import { checkServiceRoleRoutes, serviceRoleProblemLines } from "../service-role-check.js"
import { fatalError, type FatalOptions } from "../ui/fatal.js"
import { assertMcpToolFunctions } from "../mcp-tools.js"
import { writeMcpToolsModule } from "../mcp-tools-generator.js"
import {
  functionsPathCandidatesFromProject,
  hooksPathFromProject,
  preferredFunctionsPathFromProject,
  resolveRuntimeProvider,
  schemaPathFromProject,
} from "../project-config.js"
import { composeStackUrl, isProjectDatabase, projectStackUrl, stackStudioUrl } from "../local-stack.js"
import { byoPreflight } from "../byo-preflight.js"
import { devApiKeys, shellServiceRoleKey } from "../dev-api-keys.js"
import { ensureEngine, engineRequest, type DiffResult } from "../engine-client.js"
import { assertEngineSupportsSchema } from "../engine-floor.js"
import {
  modelsWithUnresolvablePreview,
  previewPlaceholderWarnings,
  unresolvablePreviewMessage,
} from "../preview-config-check.js"
import { patternProblems } from "../pattern-config-check.js"
import { hasEngineOverride, pinnedVersion } from "../binary-cache.js"
import {
  formatSecurityDrift,
  consentChanges,
  isRisky,
  riskyQuestion,
  plannedChanges,
  printDiffOperations,
  printDiffWarnings,
  securityDrift,
  type PlannedChange,
} from "../diff-output.js"
import { printRoleAccess } from "../diff-access.js"
import { printChannelChanges } from "../diff-channels.js"
import { manifestMcpApp } from "@supatype/schema-extract/mcp-app-manifest"
import { checkStalePush, expectationOf, readPushHistory, rememberPush, type PushHistory } from "../stale-push.js"
import { warnOnMissingConsentPage } from "../mcp-consent-probe.js"
import { printAppMcpPush, printExposureChanges, readPushedMcpApp } from "../mcp-app-report.js"
import { printPushWarnings } from "../engine-push-output.js"
import { askToOverwrite, pushConsentingToDrift } from "../drift-consent.js"
import { consentDepsFromDiff, pushConsentingToDestructive, settleRenames } from "../destructive-consent.js"
import { adoptKeysNeed, OVERWRITE_DRIFT_NEED, RUN_HOOKS_NEED } from "../engine-ownership-gate.js"
import { pushOfferingAdoption, targetAdoptionSteps } from "../adopt-walkthrough.js"
import { explainingRefusal } from "../push-refusal.js"
import { isParsedBuckets, provisionBucketsFromAst, unprovisionedBuckets, type ParsedBuckets } from "../storage-provision.js"
import { postApplyFailed } from "../post-apply.js"
import { assertCloudAuthSettings, pushAuthSettings } from "../auth-settings-push.js"
import { pushCorsOrigins } from "../cors-origins-push.js"
import { pushPlatformSettings } from "../platform-settings-push.js"
import { pushSettingsConfig } from "../settings-push.js"
import { isHookDeployAnswer, isHookMap, isJsonObject, type HookDeployAnswer, type HookDeployBody } from "@supatype/shared"
import { publicEnvFor } from "@supatype/types"
import { publicValueCount, pushPublicEnv } from "../site-public-env.js"
import type { ExtractedSchemaAstV2 } from "@supatype/schema-extract/schema-ast-v2"
import { CREATE_FIRST_ADMIN_HINT, ensureFirstAdminUser } from "./admin.js"
import { withAdminRoles } from "../studio-admin-roles.js"
import { fetchAdminDocument, type EngineAdminDocument } from "../admin-document.js"
import { cacheKeyspaceNotes, cacheSeedingNotes, cloudCacheNotes } from "../api-config-cache.js"
import { rowCacheReconcileNotes } from "../rowcache-reconcile.js"
import { waitForRestReady } from "../rest-ready.js"
import type { SupatypeProjectConfig } from "../project-config.js"
import {
  requireTargetFeatures,
  resolveTarget,
  targetHookSupport,
  type HookFiles,
  targetSchemaAdopt,
  targetSchemaDiff,
  targetSchemaPush,
  schemaPgSchema,
  type DeployTarget,
  type PushExpectation,
} from "../resolve-target.js"
import { loadProjectLink } from "../link.js"
import { composeRenderMode } from "../compose-render-mode.js"
import { targetFetch, TargetApiError } from "../target-client.js"
import { sayTargetWarning } from "../target-warning.js"
import { targetRequest } from "../target-request.js"
import {
  buildSchemaSourcesPayload,
} from "../schema-sources.js"
import { confirm, logSkippedConfirm } from "../ui/confirm.js"
import { error, info, plain, warn } from "../ui/messages.js"
import { printPlanSql } from "../plan-sql.js"
import { printDiff } from "./diff.js"
import { withSpinner } from "../ui/progress.js"
import { projectOutputPaths, writeGeneratedTypes } from "../type-generation.js"
import { isInteractive } from "../ui/interactive.js"
import { errorMessage } from "../error-message.js"

export function registerPush(program: Command): void {
  program
    .command("push")
    .description(
      "Push schema to the database: diff, prompt for destructive changes, apply migration, generate types",
    )
    .option("--yes", "Skip confirmation prompts for destructive changes")
    .option(
      "--dry-run",
      "Print the change list and the SQL the push would apply, then stop: nothing is applied, asked or recorded",
    )
    .option("--connection <url>", "Database connection URL (overrides config)")
    .option("--env <name>", "Target environment when linked")
    .option("--direct", "Use local engine subprocess (skip control plane)")
    .option("--local", "Alias for --direct")
    .option(
      "--overwrite-drift",
      "Put back policies, grants, labels and RLS changed outside Supatype without asking",
    )
    .option(
      "--run-hooks",
      "Fire after-hooks for the rows this push's data migrations rewrite (skipped by default)",
    )
    .option(
      "--force-over-mcp",
      "Supatype Cloud: push even though the last push came from the hosted MCP or another agent and these files differ from it",
    )
    .option(
      "--force-over-newer",
      "Push even though the target's newest push has schema changes this branch does not, undoing them",
    )
    .option(
      "--reset-auth-overrides",
      "Supatype Cloud: drop the auth settings saved in Studio so the config's apply in full",
    )
    .option(
      "--force-over-deployed",
      "Supatype Cloud: overwrite app MCP, publishing and realtime settings changed in Studio or by the MCP since the last push, and re-lock them to the config",
    )
    .action(async (opts: {
      yes?: boolean
      dryRun?: boolean
      overwriteDrift?: boolean
      runHooks?: boolean
      resetAuthOverrides?: boolean
      forceOverMcp?: boolean
      forceOverNewer?: boolean
      forceOverDeployed?: boolean
      connection?: string
      env?: string
      direct?: boolean
      local?: boolean
    }) => {
      const cwd = process.cwd()
      const config = pushConfig(cwd, opts)
      requireLocalStack(cwd, config, "push", { connection: opts.connection, direct: opts.direct === true || opts.local === true })
      const pgSchema = schemaPgSchema(cwd)
      const ast = pushAst(cwd, config)
      // Before the checks below, which look for the handlers on disk. A dry run writes them too.
      for (const line of syncFeatureHandlers(cwd, config, ast)) info(line)
      const maps = assertPushPreflight(cwd, config, ast, fatalError)

      const run: PushRun = {
        yes: opts.yes ?? false,
        overwriteDrift: opts.overwriteDrift ?? false,
        runHooks: opts.runHooks ?? false,
        resetAuthOverrides: opts.resetAuthOverrides ?? false,
        forceOverMcp: opts.forceOverMcp ?? false,
        forceOverNewer: opts.forceOverNewer ?? false,
        forceOverDeployed: opts.forceOverDeployed ?? false,
        dryRun: opts.dryRun ?? false,
        connection: opts.connection,
      }
      // A refusal (access changed by hand, another push running, an image Docker could not pull)
      // ends with what to do about it, whichever way the push went.
      // Unmanaged tables, lost data, filled rows and wider access are spoken to by the push's own walkthrough.
      await explainingRefusal("supatype push", () => pushWherever(cwd, config, { ast, maps, pgSchema, run, opts }), [
        "unmanaged-tables",
        "destructive",
        "backfill",
        "widen-access",
      ])
    })
}

/**
 * The config a push runs with. A push to a production stack leaves `supatype.local.config.ts` out:
 * that override is the developer's, and the push used to apply it in production. A production stack
 * is a linked self-host server, or the project's own docker stack while it runs standalone (or none
 * runs, which a push starts as standalone).
 */
export function pushConfig(cwd: string, opts: { connection?: string; direct?: boolean; local?: boolean }): SupatypeProjectConfig {
  const config = loadConfig(cwd)
  if (opts.connection || opts.direct === true || opts.local === true) return config
  const link = loadProjectLink(cwd)
  if (link !== null) return link.kind === "self-host" ? loadConfig(cwd, { local: false }) : config
  if (resolveRuntimeProvider(config) !== "docker") return config
  return composeRenderMode(cwd, config.project.name) === "standalone" ? loadConfig(cwd, { local: false }) : config
}

/** The schema a push sends: the project's, with its publishing config and its rename journal. */
export function pushAst(cwd: string, config: SupatypeProjectConfig): ExtractedSchemaAstV2 {
  const ast = withPublishing(loadSchemaAst(schemaPathFromProject(config, cwd), cwd), config)
  assertMcpToolFunctions(ast, config, cwd)
  return ast
}

/** Where `push` sends the schema: a linked project, a docker stack, or a database directly. */
async function pushWherever(
  cwd: string,
  config: SupatypeProjectConfig,
  push: { ast: unknown; maps: ProjectMaps; pgSchema: string; run: PushRun; opts: { connection?: string; env?: string; direct?: boolean; local?: boolean } },
): Promise<void> {
  const { ast, maps, pgSchema, run, opts } = push
  const useDirect = opts.direct === true || opts.local === true || Boolean(opts.connection)
  if (run.dryRun === true && !loadProjectLink(cwd) && !useDirect && resolveRuntimeProvider(config) === "docker") {
    const localTarget = resolveTarget(cwd, { env: opts.env })
    if (!(localTarget.mode === "local" && localTarget.token)) {
      await dryRunDocker(cwd, config, { ast, pgSchema })
      return
    }
  }
  const route = pushRoute(cwd, config, opts)
  if (route.kind === "docker") await pushDocker(cwd, config, run)
  else await pushViaTarget(cwd, config, route.target, { ast, maps, pgSchema }, run)
}

/** Where a push that applies goes: through a deploy target, or the docker project's own compose engine. */
export type PushRoute = { kind: "target"; target: DeployTarget } | { kind: "docker" }

/**
 * Where a push that applies (not a dry run) is sent: a linked project, the local stack's control
 * plane, the docker project's compose engine, or a database directly. `supatype push` and the MCP
 * `push` tool both route through here, so neither can send a push somewhere the other would not.
 */
export function pushRoute(
  cwd: string,
  config: SupatypeProjectConfig,
  opts: { connection?: string; env?: string; direct?: boolean; local?: boolean },
): PushRoute {
  const useDirect = opts.direct === true || opts.local === true || Boolean(opts.connection)
  if (loadProjectLink(cwd) && !useDirect) return { kind: "target", target: resolveTarget(cwd, { env: opts.env }) }
  if (!useDirect && resolveRuntimeProvider(config) === "docker") {
    const localTarget = resolveTarget(cwd, { env: opts.env })
    return localTarget.mode === "local" && localTarget.token ? { kind: "target", target: localTarget } : { kind: "docker" }
  }
  return { kind: "target", target: resolveTarget(cwd, { env: opts.env, direct: true, connection: opts.connection }) }
}

/**
 * `push --dry-run` on a docker project with no local control plane: the diff the stack's engine
 * reads, then the SQL it would write. Nothing is applied, asked or recorded.
 */
async function dryRunDocker(cwd: string, config: SupatypeProjectConfig, plan: { ast: unknown; pgSchema: string }): Promise<void> {
  const { dockerDiff } = await import("../dev-compose.js")
  const diff = await withSpinner("Diffing against database", () => dockerDiff(cwd, config))
  if (diff === undefined) {
    plain("The engine returned no diff, so there is no SQL to show.")
    return
  }
  printDiff(diff)
  await printPlanSql(diff, { cwd, config, target: { mode: "local", environment: "local" }, ast: plan.ast, schema: plan.pgSchema })
}

/** What applies a docker project's push: the stack's schema-engine container, or `overrides.engine`. */
export type DockerPushEngine = "compose" | "host"

/**
 * The one line a docker push prints while it applies, naming the engine that applies it. A forced
 * attempt is the retry after the engine refused a destructive change or a table rewrite and
 * consent was given, so it says that rather than printing the first attempt's line a second time.
 */
export function dockerApplyMessage(force: boolean, engine: DockerPushEngine): string {
  const via = engine === "host" ? "local engine (overrides.engine)" : "Docker Compose"
  return force
    ? `Applying schema via ${via}, with the destructive changes and rewrites now allowed`
    : `Applying schema via ${via}`
}

/**
 * `supatype push` on a docker project with no local control plane. No diff is read first on this
 * path, so the engine's refusals are where drift, unmanaged tables and lost data show up, and each
 * is asked about here: a change that drops data needs a yes in a terminal, or `--yes`.
 */
async function pushDocker(cwd: string, config: SupatypeProjectConfig, run: PushRun): Promise<void> {
  const { composeAuditArgs, dockerDiff, dockerAdoptionSteps, pushSchemaDocker, requireDockerFeatures } =
    await import("../dev-compose.js")
  const audit = await composeAuditArgs(cwd, config)
  const gate = () => requireDockerFeatures(cwd, config, [OVERWRITE_DRIFT_NEED])
  if (run.overwriteDrift) await gate()
  if (run.runHooks === true) await requireDockerFeatures(cwd, config, [RUN_HOOKS_NEED])
  const engine: DockerPushEngine = hasEngineOverride(config) ? "host" : "compose"
  const runHooks = run.runHooks === true
  // Each role's access is shown before the first attempt applies; one retried after a question
  // has shown it already.
  let attempts = 0
  const access = () => (attempts++ === 0 ? "plan" : "quiet")
  const applying = (overwriteDrift: boolean) =>
    pushConsentingToDestructive(
      (force) =>
        withSpinner(dockerApplyMessage(force, engine), () =>
          pushSchemaDocker(cwd, config, { overwriteDrift, force, audit, runHooks, access: access() }),
        ),
      { yes: run.yes, apply: "supatype push --yes" },
      consentDepsFromDiff(cwd, () => dockerDiff(cwd, config)),
    )
  const stepFailed = await pushOfferingAdoption(
    () => pushConsentingToDrift(applying, run, { beforeOverwrite: gate }),
    dockerAdoptionSteps(cwd, config),
    { yes: run.yes, retry: "supatype push" },
  )
  await reportDockerAppMcp(cwd, config)
  // Ends as a push to any other target does when a step after the schema failed (issue 301).
  reportLocalPush({ mode: "local", environment: "local" }, undefined, stepFailed === true)
}

/**
 * The app MCP line a push to the project's compose stack ends with, as every other push does, read
 * from the manifest that push just wrote. Nothing when it wrote none.
 */
export async function reportDockerAppMcp(cwd: string, config: SupatypeProjectConfig): Promise<void> {
  const app = readPushedMcpApp(cwd)
  if (app === undefined) return
  printAppMcpPush(app, composeStackUrl(cwd, config))
  await warnOnMissingConsentPage(config)
}

/** How this push was asked to treat what needs a person's say. */
export interface PushRun {
  /** `--yes`: skip the prompts. */
  yes: boolean
  /** `--overwrite-drift`: put back access changed outside Supatype without asking (plan 3.5). */
  overwriteDrift: boolean
  /** `--run-hooks`: the push's data migrations fire after-hooks, which they skip by default. */
  runHooks?: boolean
  /** `--reset-auth-overrides`: a push to Cloud drops the auth settings saved in Studio first. */
  resetAuthOverrides?: boolean
  /** `--force-over-mcp`: push to Cloud although the last push came from an agent and the files differ. */
  forceOverMcp?: boolean
  /** `--force-over-newer`: push although the target's newest push has schema changes this branch does not. */
  forceOverNewer?: boolean
  /** `--force-over-deployed`: overwrite settings changed in Studio or by the MCP since the last push. */
  forceOverDeployed?: boolean
  /** `--dry-run`: print the plan and its SQL, then stop before anything is asked, applied or recorded. */
  dryRun?: boolean
  /** `--connection`, when one was named. */
  connection?: string | undefined
}

/**
 * Plan 3.5: access changed or removed outside Supatype is put back only with consent. Shows each
 * object, then asks when a person is there; a push that cannot ask stops, since a pipeline must not
 * revert a deliberate hand edit and a rollback could not bring it back. Returns whether to
 * overwrite, or `null` when the push should not go ahead.
 */
export async function consentToSecurityDrift(
  diff: Pick<DiffResult, "reconcile">,
  run: PushRun,
): Promise<boolean | null> {
  if (run.overwriteDrift) return true
  const drifted = securityDrift(diff)
  if (drifted.length === 0) return false
  plain(`\n${drifted.length} object(s) that decide who may read or write were changed outside Supatype:\n`)
  for (const line of formatSecurityDrift(drifted)) plain(line)
  if (run.yes || !isInteractive()) {
    plain(
      "\nNothing was applied. Run the push interactively to review this, or pass --overwrite-drift to put Supatype's definitions back.",
    )
    process.exitCode = 1
    return null
  }
  return (await askToOverwrite()) ? true : null
}

/** Whether the risky changes may go ahead: `--yes`, or a yes in a terminal. None asks nothing. */
async function confirmRiskyChanges(changes: readonly PlannedChange[], run: PushRun): Promise<boolean> {
  const risky = changes.filter(isRisky)
  if (risky.length === 0 || run.yes) return true
  if (!isInteractive()) {
    logSkippedConfirm(`${risky.length} risky change(s) require confirmation`)
    // A refusal in CI is a failed push, not a successful one that happened to apply nothing.
    process.exitCode = 1
    return false
  }
  return confirm(riskyQuestion(risky), { default: false })
}

async function pushViaTarget(
  cwd: string,
  config: SupatypeProjectConfig,
  target: DeployTarget,
  schema: { ast: unknown; maps: ProjectMaps; pgSchema: string },
  run: PushRun,
): Promise<void> {
  let { ast } = schema
  const { maps, pgSchema } = schema
  // Before anything is read or asked: a server or engine that cannot honour the flag says so now.
  if (run.overwriteDrift) await requireTargetFeatures(target, [OVERWRITE_DRIFT_NEED])
  if (run.runHooks === true) await requireTargetFeatures(target, [RUN_HOOKS_NEED])
  // Before the schema is applied: a config Cloud cannot take is refused with nothing changed.
  assertCloudAuthSettings(config, target)
  if (!(await mcpGuardAllows(cwd, target, ast, run))) return
  if (run.dryRun !== true && (await pushSettingsConfig(config, target, { forceOverDeployed: run.forceOverDeployed === true }))) return
  if (!(await databaseIsReady(cwd, config, target, ast))) return
  const history = await readPushHistory(config, target, run.connection)
  const plan = (schema: unknown) =>
    withSpinner("Diffing against database", () => targetSchemaDiff(target, schema, { schema: pgSchema }))
  let diff = await plan(ast)
  // A rename recorded is a different schema: built and planned again, with the journal carrying it.
  if (!run.dryRun && (await recordedRenames(cwd, diff, run))) {
    ast = pushAst(cwd, config)
    diff = await plan(ast)
  }
  // The differ's operations and the reconcile's changes together: a push with only reconciled
  // objects to change still applies a migration, and is confirmed like any other.
  const changes = plannedChanges(diff)
  printDiffWarnings(diff)

  if (changes.length === 0) info(run.dryRun ? "Schema matches the database (no DDL)." : "Schema matches the database (no DDL). Syncing Studio metadata...")
  else printDiffOperations(diff)
  // What each API role is left with, before anything is asked or applied (issue 16).
  printRoleAccess(diff)
  printChannelChanges(diff)
  printExposureChanges(readPushedMcpApp(cwd), manifestMcpApp(ast, config))
  if (changes.length > 0 && !(await staleGuardAllows(cwd, config, target, history, run))) return
  if (run.dryRun) {
    await printPlanSql(diff, { cwd, config, target, ast, schema: pgSchema, connection: run.connection })
    return
  }
  if (!(await confirmRiskyChanges([...changes, ...consentChanges(diff)], run))) {
    plain("Aborted.")
    return
  }

  const overwriteDrift = await consentToSecurityDrift(diff, run)
  if (overwriteDrift === null) return
  // Consent given at the prompt rather than by the flag still sends the flag.
  if (overwriteDrift && !run.overwriteDrift) {
    await requireTargetFeatures(target, [OVERWRITE_DRIFT_NEED])
  }

  // After every question, before the schema: a hooks deploy the target would refuse stops the push here.
  const hooks = await checkHooksBeforeSchema(cwd, config, target, ast, maps)
  if (hooks === null) return

  const pushResult = await applyToTarget(cwd, { target, ast, pgSchema, expect: expectationOf(history) }, { ...run, overwriteDrift }, changes.length > 0)
  // Declined at the drift question: nothing more was applied, and that was said.
  if (pushResult === undefined) return

  await finishAppliedPush({ cwd, config, target, ast, maps, ...(hooks !== undefined && { hooks }) }, pushResult, diff.warnings ?? [], run)
}

/**
 * Whether a push to Cloud may go on: not when the environment's last push came from an agent
 * and these schema files or hook handlers differ from it (said, exit code 1), unless `--force-over-mcp`. A dry run changes
 * nothing, so it is not held back.
 */
async function mcpGuardAllows(cwd: string, target: DeployTarget, ast: unknown, run: PushRun): Promise<boolean> {
  if (run.forceOverMcp === true || run.dryRun === true) return true
  const refusal = await mcpOverwriteRefusal(cwd, target, ast)
  if (refusal === undefined) return true
  error(refusal)
  process.exitCode = 1
  return false
}

/**
 * Whether a push may go on over the target's newest one: not when that has schema changes this branch
 * does not (said, exit code 1), unless `--force-over-newer`. A dry run changes nothing, so it is told
 * and goes on.
 */
async function staleGuardAllows(cwd: string, config: SupatypeProjectConfig, target: DeployTarget, history: PushHistory | undefined, run: PushRun): Promise<boolean> {
  if (run.forceOverNewer === true) return true
  const found = await checkStalePush(cwd, config, target, history)
  if (found.kind === "clear") return true
  if (found.kind === "unchecked" || run.dryRun === true) {
    warn(found.message)
    return true
  }
  error(found.message)
  process.exitCode = 1
  return false
}

/**
 * Everything a push to a target does once its schema is applied: says what was applied, caches the
 * schema sources, reports the engine's warnings, then the steps after the schema (hooks, public
 * values, auth settings, generated files). One path for `supatype push` and the MCP `push` tool.
 * True when a step after the schema failed; each says so itself (post-apply.ts).
 */
export async function finishAppliedPush(
  push: { cwd: string; config: SupatypeProjectConfig; target: DeployTarget; ast: unknown; hooks?: PreparedHooks; maps?: ProjectMaps },
  pushResult: Awaited<ReturnType<typeof targetSchemaPush>>,
  diffWarnings: readonly string[],
  run: Pick<PushRun, "resetAuthOverrides">,
): Promise<boolean> {
  const { cwd, config, target, ast, maps } = push
  if ((pushResult as { status?: string }).status === "up_to_date") {
    info("Schema is up to date.")
  } else {
    info((pushResult as { message?: string }).message ?? "Migration applied.")
    const migrationName = (pushResult as { name?: string }).name
    const schemaSources = buildSchemaSourcesPayload(cwd)
    if (migrationName && schemaSources) {
      await rememberPush(cwd, migrationName, schemaSources.gz)
    }
  }
  // The diff's were printed before applying; what is left is what the push found once applied.
  printPushWarnings(pushResult, diffWarnings)

  const stepFailed = await runPostApplySteps(cwd, config, target, ast, push.hooks, maps)
  // After the hooks, which restart the worker, and whatever they did: neither needs the other.
  const publicEnvFailed = target.mode === "cloud" || target.mode === "self-host" ? await deployPublicEnvToTarget(config, target) : false
  const authFailed = await pushAuthSettings(cwd, config, target, { resetOverrides: run.resetAuthOverrides === true })
  // A linked self-host server runs the same compose stack, with the same PostgREST to wait for.
  if (target.mode === "self-host") await waitForRestReady(target.apiBaseUrl, undefined)

  const failed = stepFailed || publicEnvFailed || authFailed
  await finishTargetPush({ cwd, config, target, ast, ...(maps !== undefined && { maps }) }, pushResult, failed)
  return failed
}

/**
 * How a push ends once the schema is applied: the project's own stack and databases finish locally,
 * a linked target reports what it did.
 */
export async function finishTargetPush(
  push: { cwd: string; config: SupatypeProjectConfig; target: DeployTarget; ast: unknown; maps?: ProjectMaps },
  pushResult: Awaited<ReturnType<typeof targetSchemaPush>>,
  stepFailed: boolean,
): Promise<void> {
  const { cwd, config, target, ast, maps } = push
  if (target.mode === "direct" || target.mode === "local") {
    await finishLocalPush(cwd, config, target, ast, maps)
    return
  }
  // A linked push writes what the project's own one does: types, client and seed builder describe
  // the schema just applied, and the next seed is refused when they describe an older one.
  // Without the local public values: the push just sent this target its own, and the self-host stack
  // in this folder serves the manifest those would be written into.
  await generateTypesLocal(cwd, ast, config, false, { syncPublicEnv: false, admin: "fetch", ...(maps !== undefined && { maps }) })
  printAppMcpPush(manifestMcpApp(ast, config), target.link?.environments?.[target.environment]?.apiUrl)
  await warnOnMissingConsentPage(config)
  reportTargetPush(target, pushResult, stepFailed)
}

/**
 * What a push and a deploy send after the schema, in order: the hooks (to a linked server), the
 * allowed origins and the platform settings (to Cloud). One list for both commands: deploy used to
 * stop at the schema, so a project only ever deployed ran without its hooks. Each step reports its own
 * failure and the rest still run; true when any failed (post-apply.ts).
 */
export async function runPostApplySteps(
  cwd: string,
  config: SupatypeProjectConfig,
  target: DeployTarget,
  ast: unknown,
  hooks?: PreparedHooks,
  maps?: ProjectMaps,
): Promise<boolean> {
  // The secrets first, so a definition a deploy just referenced finds its values already stored.
  const secretsFailed = await pushSecretsFor({ cwd, config, target, ast }, maps ?? (hooks?.kind === "ready" ? hooks.maps : undefined))
  const hooksFailed = target.mode === "cloud" || target.mode === "self-host"
    ? await deployHooksToTarget(cwd, config, target, ast, hooks, maps)
    : false
  const corsFailed = await pushCorsOrigins(target, config)
  const platformFailed = await pushPlatformSettings(cwd, config, target)
  return secretsFailed || hooksFailed || corsFailed || platformFailed
}

/**
 * The integration secrets step. Uses the maps the preflight built (`maps`, or the ones the prepared
 * hooks carry), so a push loads each definition once. A caller that skipped the preflight and has
 * nothing prepared gets them built here, and a definition that does not compile fails the step.
 */
async function pushSecretsFor(
  push: { cwd: string; config: SupatypeProjectConfig; target: DeployTarget; ast: unknown },
  maps: ProjectMaps | undefined,
): Promise<boolean> {
  const { cwd, config, target, ast } = push
  const carried = maps === undefined ? integrationMapsOrFailure(cwd, config, ast) : { maps }
  if ("report" in carried) return carried.report()
  return pushIntegrationSecrets(
    carried.maps.integrations,
    target,
    projectEnvironment(cwd),
    siteRebuildSecretNames(config),
    { webhooks: webhookSecretNamesFromMaps(carried.maps.webhooks), emails: emailSecretNamesFromMap(carried.maps.emails) },
  )
}


/**
 * How a push to a linked target ended. One whose step after the schema failed ends with that, not
 * "Pushed to ..." and the API URL, which read as success above the failure.
 */
export function reportTargetPush(
  target: DeployTarget,
  pushResult: Awaited<ReturnType<typeof targetSchemaPush>>,
  stepFailed: boolean,
): void {
  if (saidUnfinished(target, stepFailed)) return
  info(`Pushed to ${pushTargetName(target)}.`)
  // Cloud only. A self-host control plane has tiers too and they mean nothing there, so the same
  // sentence would be telling a self-hosted project to upgrade something it already has.
  if (target.mode === "cloud") {
    for (const note of cloudCacheNotes(pushResult.cache)) info(note)
  }
  const envUrl = target.link?.environments?.[target.environment]?.apiUrl?.replace(/\/$/, "")
  if (envUrl) {
    plain(`\nProject API: ${envUrl}`)
  }
}

/**
 * Says a push did not finish when a step after the schema failed; true when it said so. Ended that
 * way rather than with what a finished push ends with, which read as success below the failure.
 */
function saidUnfinished(target: Pick<DeployTarget, "mode" | "environment">, stepFailed: boolean): boolean {
  if (stepFailed) error(`The push to ${pushTargetName(target)} did not finish: the schema is applied, but a step after it failed (above).`)
  return stepFailed
}

/** The push's target as the user knows it, rather than its internal mode and environment. */
function pushTargetName(target: Pick<DeployTarget, "mode" | "environment">): string {
  switch (target.mode) {
    case "direct":
      return "this project's database"
    case "local":
      return "this project's local stack"
    case "cloud":
      return `Supatype Cloud (${target.environment})`
    case "self-host":
      return `the self-hosted server (${target.environment})`
  }
}

/** How a push to the project's own stack ends: unfinished, or with its Studio link when it has one. */
export function reportLocalPush(target: Pick<DeployTarget, "mode" | "environment">, studioUrl: string | undefined, stepFailed: boolean): void {
  if (saidUnfinished(target, stepFailed)) return
  if (studioUrl !== undefined) plain(`\nStudio: ${studioUrl}`)
}

/**
 * The renames the diff offers, settled as every push settles them (`settleRenames`): asked about in
 * a terminal, each yes recorded in the rename journal, or named with the command that records them
 * anywhere else. True when one was recorded. `--yes` asks nothing: it is consent to the push as it
 * stands.
 */
async function recordedRenames(cwd: string, diff: DiffResult, run: PushRun): Promise<boolean> {
  if (run.yes) return false
  const ask = (question: string) => confirm(question, { default: false })
  const settled = await settleRenames(consentDepsFromDiff(cwd, async () => diff), isInteractive(), ask)
  for (const line of settled.hint) plain(line)
  return settled.written > 0
}

/**
 * Push to `to`, offering adoption when it refuses unmanaged tables. `run.overwriteDrift` is the
 * consent already given, by the flag or at the diff's question.
 *
 * The diff can be clean and the push still refused over access: a hand edit can land while the
 * person reads the diff (C08). That refusal is asked about as the diff's drift is, and a yes pushes
 * again with consent. Undefined when the person said no.
 */
function applyToTarget(
  cwd: string,
  to: { target: DeployTarget; ast: unknown; pgSchema: string; expect: PushExpectation | undefined },
  run: PushRun,
  migrating: boolean,
): Promise<Awaited<ReturnType<typeof targetSchemaPush>> | undefined> {
  const { target, ast, pgSchema, expect } = to
  const applying = (overwriteDrift: boolean) =>
    withSpinner(migrating ? "Applying migration" : "Syncing with engine", () =>
      targetSchemaPush(target, ast, {
        cwd,
        force: true,
        schema: pgSchema,
        schemaSources: buildSchemaSourcesPayload(cwd),
        overwriteDrift,
        runHooks: run.runHooks === true,
        expect,
      }),
    )
  return pushOfferingAdoption(
    () => pushConsentingToDrift(applying, run, { beforeOverwrite: () => requireTargetFeatures(target, [OVERWRITE_DRIFT_NEED]) }),
    targetAdoptionSteps(
      (yes, keys) => targetSchemaAdopt(target, ast, { schema: pgSchema, yes, ...(keys !== undefined && { keys }) }),
      // Before anyone is asked: applying sends the previewed keys, which this target must honour.
      (keys) => requireTargetFeatures(target, [adoptKeysNeed(keys)]),
    ),
    { yes: run.yes, retry: "supatype push" },
  )
}

/**
 * After a push the engine ran here: the admin config, the first admin, the generated files, and,
 * for the project's own running stack only, its storage buckets and Studio link.
 *
 * A push to some other database (`--connection`, or an external one) has no stack of this project
 * behind it, so it provisions no buckets and prints no Studio link: the default gateway port may be
 * another project's on a machine running two.
 */
async function finishLocalPush(cwd: string, config: SupatypeProjectConfig, target: DeployTarget, ast: unknown, maps?: ProjectMaps): Promise<void> {
  const engineAdmin = await writeLocalAdminConfig(ast, config)
  const stackUrl = projectStackUrl(cwd, config, target.databaseUrl)
  const studioUrl = stackStudioUrl(config, stackUrl)
  const adminFailed = target.databaseUrl ? await firstAdminFailed(target.databaseUrl, { cwd, studioUrl }) : false
  const written = await generateTypesLocal(cwd, ast, config, isProjectDatabase(cwd, config, target.databaseUrl), {
    admin: engineAdmin,
    ...(maps !== undefined && { maps }),
  })
  if (stackUrl !== undefined && resolveRuntimeProvider(config) === "docker") {
    // The stack's worker started before this file existed on a first push, and loads handlers once.
    await reloadHooksWorker(cwd, config, written, { baseUrl: stackUrl, anonKey: devApiKeys(cwd).anonKey })
    // A push to the running stack's database can change its tier, and PostgREST follows.
    const { followRecordedTier } = await import("../dev-compose.js")
    await followRecordedTier(cwd, config, { recreate: true })
  }
  const storageFailed = stackUrl !== undefined && (await provisionLocalStorage(ast, config, stackUrl))
  if (stackUrl !== undefined && resolveRuntimeProvider(config) === "docker") {
    await waitForRestReady(stackUrl, devApiKeys(cwd).anonKey)
  }
  await reportCacheSeeding(cwd, ast)
  printAppMcpPush(manifestMcpApp(ast, config), stackUrl)
  await warnOnMissingConsentPage(config)
  reportLocalPush(target, studioUrl, storageFailed || adminFailed)
}

/**
 * The first admin, after the schema is applied. A failure is said the way every step after the
 * apply says one, and ends the push non-zero (post-apply.ts). True when it failed.
 */
async function firstAdminFailed(databaseUrl: string, options: { cwd: string; studioUrl: string | undefined }): Promise<boolean> {
  try {
    await ensureFirstAdminUser(databaseUrl, options)
    return false
  } catch (err) {
    postApplyFailed(`the first admin user was not made: ${errorMessage(err)}`, CREATE_FIRST_ADMIN_HINT)
    return true
  }
}

/**
 * For a database this project does not run, whether it has what the push needs, saying what is
 * missing and how to add it when not. The project's own database always does.
 */
async function databaseIsReady(
  cwd: string,
  config: SupatypeProjectConfig,
  target: DeployTarget,
  ast: unknown,
): Promise<boolean> {
  const gaps = await databaseGaps(cwd, config, target, ast)
  if (gaps.length === 0) return true
  plain("\nThis database is missing what Supatype needs. Nothing was applied.\n")
  for (const line of gaps) plain(line)
  process.exitCode = 1
  return false
}

/**
 * What a database this project does not run is missing for the push, one line each, or nothing when
 * it is ready. Only a direct connection to someone else's database is checked: the project's own
 * database, and a linked target, always have what the push needs.
 */
export async function databaseGaps(
  cwd: string,
  config: SupatypeProjectConfig,
  target: DeployTarget,
  ast: unknown,
): Promise<string[]> {
  if (target.mode !== "direct" || target.databaseUrl === undefined) return []
  if (isProjectDatabase(cwd, config, target.databaseUrl)) return []
  return byoPreflight(target.databaseUrl, ast)
}

/**
 * Upload the hooks this schema names to a managed stack.
 *
 * On `push` rather than `functions deploy`, because the hook *map* comes from the schema: the two have
 * to move together, and a map naming a handler that was never uploaded turns every write to that table
 * into a 503.
 *
 * The handler types are written locally as well. A project pushing to cloud still edits its hooks on
 * this machine, and `hooks/_supatype/hooks.ts` is what makes them typed, it is generated, never
 * committed, so a fresh clone that has only ever pushed to cloud would otherwise have no types at all.
 */
export async function deployHooksToTarget(
  cwd: string,
  config: SupatypeProjectConfig,
  target: DeployTarget,
  ast: unknown,
  prepared?: PreparedHooks,
  maps?: ProjectMaps,
): Promise<boolean> {
  const hooks = prepared ?? (await prepareHooksDeploy(cwd, config, target, ast, maps))
  if (hooks.kind === "failed") return hooks.report()
  return uploadHooks(target, hooks.body, hooks.count, hooks.failed)
}

/**
 * The hooks deploy of a push, built once: either the body to send (with how many hooks it names and
 * which failed their checks), or why none can be sent, reported when the deploy runs after the schema.
 * The check before the schema and the deploy after it send this same body. `maps` are the manifest maps
 * the body was built from, the integration definitions among them, for the steps that follow.
 */
export type PreparedHooks =
  | { kind: "ready"; body: HookDeployBody; maps: ProjectMaps; count: number; failed: readonly HookFailure[] }
  | { kind: "failed"; report: () => true }

/** Writes the hook and MCP tool handler types the project's handlers import, and says which it wrote. */
function writeHandlerTypes(cwd: string, config: SupatypeProjectConfig, ast: unknown): void {
  const hooksPath = writeHooksModule(cwd, hooksPathFromProject(config, cwd), ast)
  if (hooksPath !== null) info(`Hook handler types written to ${hooksPath}`)
  const toolsPath = writeMcpToolsModule(cwd, preferredFunctionsPathFromProject(config, cwd), ast)
  if (toolsPath !== null) info(`MCP tool handler types written to ${toolsPath}`)
}

/** The handlers a deploy sends: the named ones with the generated adapter, which goes only beside a handler. */
function withAdapter<T>(named: T[], adapter: T | null): T[] {
  return adapter === null || named.length === 0 ? named : [...named, adapter]
}

/**
 * Builds what {@link deployHooksToTarget} sends, writing the handler types locally on the way.
 * `maps` are the ones the preflight built; a caller without them gets them built here.
 */
export async function prepareHooksDeploy(
  cwd: string,
  config: SupatypeProjectConfig,
  target: DeployTarget,
  ast: unknown,
  carried?: ProjectMaps,
): Promise<PreparedHooks> {
  writeHandlerTypes(cwd, config, ast)
  const hooksDir = hooksPathFromProject(config, cwd)

  let support: { files: HookFiles; keep: boolean }
  try {
    support = await targetHookSupport(target)
  } catch (err) {
    // Nothing is sent to a target that could not say what it takes: the hooks deployed before stay.
    const said = `its hooks were not deployed: ${target.apiBaseUrl} could not say what it takes (${errorMessage(err)})`
    return { kind: "failed", report: () => (postApplyFailed(said), true) }
  }
  const project = carried === undefined ? integrationMapsOrFailure(cwd, config, ast) : { maps: carried }
  if ("report" in project) return { kind: "failed", report: project.report }
  // Each hook is checked on its own: a failed one is kept on the target as it is (`keep`), where the
  // target deploys hook by hook; anywhere else a failed one means none is sent.
  const upload = readHookUpload(cwd, hooksDir, ast, support.files, integrationHandlerNames(project.maps))
  const failed = upload?.failed ?? []
  if (failed.length > 0 && !support.keep) return { kind: "failed", report: () => reportNoneSent(target, failed) }
  // One body for every target, the manifest's maps in it: a self-host stack learns the validator,
  // cache and table maps only here, as a local push writes them (applied-ast-artifacts.ts). It
  // is sent on every push, empty when the schema declares nothing, so it clears what the target was
  // given before from wherever that push came: a record kept on one machine missed a fresh clone's.
  const named = upload?.handlers ?? []
  const handlers = withAdapter(named, readGeneratedAdapter(hooksDir))
  const keep = failed.length > 0 ? { keep: failed.map((hook) => hook.name) } : {}
  const body = { handlers, ...deployMapsOf(project.maps), ...keep }
  return { kind: "ready", body, maps: project.maps, count: named.length, failed }
}

/**
 * The project's maps with its compiled integration definitions, or the report of why they cannot be
 * sent. The preflight refuses the same problems before anything is applied; this is for a caller that
 * skipped it.
 */
function integrationMapsOrFailure(
  cwd: string,
  config: SupatypeProjectConfig,
  ast: unknown,
): IntegrationDeployMaps | { report: () => true } {
  try {
    return buildIntegrationMaps(cwd, config, ast)
  } catch (err) {
    const lines = integrationProblemLines(err)
    if (lines === undefined) throw err
    return { report: () => (postApplyFailed(`its integrations were not deployed: ${lines.join("; ")}`), true) }
  }
}

/**
 * Before the schema is applied: asks the target whether it would take the hooks this push deploys
 * (`POST /hooks/check`, the deploy's own body and headers, writes nothing), so a hooks deploy over the
 * environment's capacity stops the push with nothing changed. Returns the prepared hooks to deploy
 * afterwards, or null when the push must stop (said, exit code 1). A target without the route (404)
 * is not checked, as before. Undefined for a target that deploys no hooks.
 */
export async function checkHooksBeforeSchema(
  cwd: string,
  config: SupatypeProjectConfig,
  target: DeployTarget,
  ast: unknown,
  maps?: ProjectMaps,
): Promise<PreparedHooks | null | undefined> {
  const { hooks, stop } = await checkHooksQuietly(cwd, config, target, ast, maps, (t, prepared) =>
    withSpinner("Checking hooks", () => hooksCheckStop(t, prepared)),
  )
  if (stop === undefined) return hooks
  // One message, so both lines reach the same stream: the headline alone went to stderr and the hint
  // to stdout, and a user or script reading stderr saw the stop without "Nothing was changed."
  error(`${stop.headline}\n  ${stop.hint}`)
  process.exitCode = 1
  return null
}

/** Why a push stopped before its schema, in two lines: what happened, and that nothing was changed. */
export interface HooksCheckStop {
  headline: string
  hint: string
}

/**
 * Sends the check for a prepared body. Undefined when the push may go on: the target took it, or has
 * no check route (404). Otherwise why it stops: a refusal (4xx) or a check that could not be made.
 */
export async function hooksCheckStop(target: DeployTarget, prepared: Extract<PreparedHooks, { kind: "ready" }>): Promise<HooksCheckStop | undefined> {
  try {
    await targetFetch(target.apiBaseUrl, target.apiPrefix, targetRequest(target, { method: "POST", subpath: "/hooks/check", body: prepared.body, handlers: prepared.count }))
    return undefined
  } catch (err) {
    if (err instanceof TargetApiError && err.status === 404) return undefined
    const name = pushTargetName(target)
    if (err instanceof TargetApiError && err.status < 500) {
      return { headline: `The push to ${name} was stopped before the schema was applied: ${err.message}`, hint: "Nothing was changed." }
    }
    return {
      headline: `The push to ${name} was not started: its hooks could not be checked first (${errorMessage(err)}).`,
      hint: "Nothing was changed. Run `supatype push` again once that is fixed.",
    }
  }
}

/**
 * The hooks check without printing, for the MCP push: the prepared hooks to deploy after the schema,
 * or the stop. `check` sends the request; the command passes one that shows a spinner.
 */
export async function checkHooksQuietly(
  cwd: string,
  config: SupatypeProjectConfig,
  target: DeployTarget,
  ast: unknown,
  maps?: ProjectMaps,
  check: typeof hooksCheckStop = hooksCheckStop,
): Promise<{ hooks?: PreparedHooks; stop?: HooksCheckStop }> {
  if (target.mode !== "cloud" && target.mode !== "self-host") return {}
  const prepared = await prepareHooksDeploy(cwd, config, target, ast, maps)
  if (prepared.kind === "failed") return { hooks: prepared }
  const stop = await check(target, prepared)
  return stop === undefined ? { hooks: prepared } : { stop }
}

/**
 * Send the target the public values `build.publicEnv` gives its environment, on every push (empty
 * when the config names none, which clears what an earlier push sent). A refusal comes after the
 * schema was applied, so it says that and ends the push non-zero (post-apply.ts). True when it failed.
 */
export async function deployPublicEnvToTarget(config: SupatypeProjectConfig, target: DeployTarget): Promise<boolean> {
  const values = publicEnvFor(config.build?.publicEnv, target.environment)
  try {
    await pushPublicEnv(target, values)
  } catch (err) {
    postApplyFailed(`its public values were not sent to ${target.apiBaseUrl}: ${errorMessage(err)}`, "The values sent before, if any, are still the ones the site reads.")
    return true
  }
  const count = Object.keys(values).length
  if (count > 0) info(`Sent ${publicValueCount(count)} for ${target.environment}`)
  return false
}

/**
 * `POST /projects/:ref/hooks/deploy` on the target, with the time limit a deploy of that many
 * handlers has. A refusal comes after the schema was applied, so it says that, which target refused
 * and what it answered.
 */
export async function uploadHooks(
  target: DeployTarget,
  body: HookDeployBody,
  count: number,
  failed: readonly HookFailure[] = [],
): Promise<boolean> {
  // Nothing declared: sent to clear whatever the target holds.
  const empty = count === 0 && failed.length === 0 && emptyDeploy(body)
  let answer: unknown
  try {
    answer = await withSpinner(empty ? "Clearing hooks the schema no longer declares" : `Deploying ${count} hook(s)`, () =>
      targetFetch(target.apiBaseUrl, target.apiPrefix, targetRequest(target, { method: "POST", subpath: "/hooks/deploy", body, restartsWorker: true, handlers: count })),
    )
    sayTargetWarning(answer)
  } catch (err) {
    postApplyFailed(
      empty
        ? `the hooks it no longer declares were not cleared on ${target.apiBaseUrl}: ${errorMessage(err)}`
        : `its ${count} hook(s) were not deployed to ${target.apiBaseUrl}: ${errorMessage(err)}`,
      "The hooks deployed before, if any, are still the ones that run.",
    )
    return true
  }
  const notDeployed = [...failed, ...(isHookDeployAnswer(answer) ? (answer.refused ?? []) : [])]
  if (notDeployed.length > 0) return reportHooksNotDeployed(target, body, notDeployed, isHookDeployAnswer(answer) ? answer : undefined)
  if (!empty) info(`Deployed ${count} hook(s)`)
  return false
}

/**
 * Names each hook not deployed, why, and what that means on the target, as its answer says: kept (its
 * previous version still runs) or locked (it had none: writes to the tables that map it are refused
 * until it deploys). Ends the push non-zero (post-apply.ts). Always true: a step after the schema failed.
 */
function reportHooksNotDeployed(
  target: DeployTarget,
  body: HookDeployBody,
  notDeployed: readonly HookFailure[],
  answer: HookDeployAnswer | undefined,
): true {
  const lines = notDeployed.flatMap(({ name, reason }) => [`${name}: ${reason}`, `  ${hookOutcome(name, body, answer)}`])
  postApplyFailed(`${notDeployed.length} hook(s) were not deployed to ${target.apiBaseUrl}:`, lines.join("\n  "))
  return true
}

/**
 * A target that does not deploy hook by hook (no {@link HOOK_KEEP_FEATURE}) takes all of a push's
 * hooks or none: with one failed, none is sent, and the ones deployed before still run. Ends the push
 * non-zero, naming each failed hook and why.
 */
function reportNoneSent(target: DeployTarget, failed: readonly HookFailure[]): true {
  const lines = failed.map(({ name, reason }) => `${name}: ${reason}`)
  lines.push("The hooks deployed before, if any, are still the ones that run.")
  postApplyFailed(`${failed.length} hook(s) failed their checks, so no hooks were sent to ${target.apiBaseUrl}:`, lines.join("\n  "))
  return true
}

/** What a hook not deployed means on the target, by its answer. */
function hookOutcome(name: string, body: HookDeployBody, answer: HookDeployAnswer | undefined): string {
  if (answer?.kept?.includes(name) === true) return "kept: its previous version still runs"
  if (answer?.locked?.includes(name) !== true) return "the target did not say whether a previous version of it is kept"
  const { refusing, logging } = tablesNaming(name, [body.map, body.validators])
  // A table whose map says onUnavailable "log" lets a write through a hook that cannot be reached.
  const parts = [
    ...(refusing.length > 0 || logging.length === 0 ? [`writes to ${refusing.length > 0 ? refusing.join(", ") : "the tables that map it"} are refused until it deploys`] : []),
    ...(logging.length > 0 ? [`writes to ${logging.join(", ")} go through without it until it deploys (onUnavailable: log)`] : []),
  ]
  return `new: ${parts.join("; ")}`
}

/** The tables whose hook or validator map names the function `name`, by what a write does while it cannot be reached. */
function tablesNaming(name: string, maps: readonly unknown[]): { refusing: string[]; logging: string[] } {
  const refusing = new Set<string>()
  const logging = new Set<string>()
  for (const map of maps) {
    if (!isHookMap(map)) continue
    for (const [table, entries] of Object.entries(map)) {
      for (const entry of Object.values(entries)) {
        if (entry.function === name) (entry.onUnavailable === "log" ? logging : refusing).add(table)
      }
    }
  }
  return { refusing: [...refusing].sort(), logging: [...logging].sort() }
}

/** Whether a deploy body carries no handler and no map entry. */
function emptyDeploy(body: HookDeployBody): boolean {
  const maps = DEPLOY_MAPS.map((spec) => body[spec.bodyKey])
  return (body.handlers ?? []).length === 0 && maps.every((map) => map === undefined || (isJsonObject(map) && Object.keys(map).length === 0))
}

/**
 * Switch on what the schema newly declares, and say what is still in the way.
 *
 * Two things have to be true for a local `.cache({ server: true })` to be served: the schema
 * declares the table, and the runtime allowlist has it on. A push writes the first, so without
 * this the second is a trip to Studio that nothing in the output asks for, the symptom being a
 * BYPASS header and a declaration that appears to do nothing.
 *
 * Never an error, and never a rewrite of an entry that already exists. See `seedApiConfigCache`.
 */
async function reportCacheSeeding(cwd: string, ast: unknown): Promise<void> {
  for (const note of await cacheSeedingNotes(cwd, ast)) info(note)
  for (const note of await cacheKeyspaceNotes(cwd, ast)) warn(note)
  // Last: it is the server answering for a schema that is applied and a manifest that is written.
  for (const note of await rowCacheReconcileNotes(cwd, ast)) info(note)
}

/** The generated adapter, flattened to the name handlers were rewritten to import. */
function readGeneratedAdapter(hooksDir: string): { name: string; source: string } | null {
  const file = join(hooksDir, "_supatype", "hooks.ts")
  if (!existsSync(file)) return null
  return adapterEntry(readFileSync(file, "utf8"))
}

async function generateTypesLocal(
  cwd: string,
  ast: unknown,
  config: SupatypeProjectConfig,
  ownDatabase: boolean,
  { syncPublicEnv = true, admin, maps }: { syncPublicEnv?: boolean; admin?: EngineAdminDocument | "fetch"; maps?: ProjectMaps } = {},
): Promise<{ workerModulesWritten: boolean }> {
  // Independent of `output`: a project with hooks needs its handler types whether or not it asked
  // for client types, and the module is written next to the functions that import it.
  // The row cache is configured at postmaster start, so this is the one cache setting a push
  // cannot make take effect on its own. Only for the project's own database: `.env` configures that
  // container, and a push to any other database has no container to recreate (A2-N4).
  const { lines, rowCache, workerModulesWritten } = writeAppliedAstArtifacts(cwd, config, ast, { rowCacheEnv: ownDatabase, syncPublicEnv, ...(maps !== undefined && { maps }) })
  for (const line of lines) info(line)
  if (rowCache !== null) {
    info(
      `${rowCacheChangeNote(rowCache)} Recreate the database container for it to take ` +
        "effect: the image writes pg_keyspace.conf at start, so a running Postgres keeps the " +
        "setting it booted with.",
    )
  }

  // The CLI writes these from the AST, at the default paths when `output` is not set: a client
  // left describing the old schema compiles against columns that no longer exist.
  const written = await withSpinner("Generating types", () =>
    writeGeneratedTypes({ cwd, ast, admin, ...projectOutputPaths(config.output) }),
  )
  for (const message of written) info(message)
  return { workerModulesWritten }
}

/** Create the schema's buckets on the project's own stack at `baseUrl`. */
async function provisionLocalStorage(ast: unknown, config: SupatypeProjectConfig, baseUrl: string): Promise<boolean> {
  const serviceRoleKey = localServiceRoleKey(config)
  if (!serviceRoleKey) return false
  await ensureEngine()
  const parsedAst = await engineRequest("/parse", { ast }, isParsedBuckets)
  return provisionSchemaBuckets(parsedAst, `${baseUrl}/storage/v1`, serviceRoleKey)
}

/**
 * Creates the schema's buckets. One the stack does not have afterwards ends the push non-zero,
 * named (post-apply.ts).
 */
export async function provisionSchemaBuckets(parsed: ParsedBuckets, storageApiUrl: string, serviceRoleKey: string): Promise<boolean> {
  const left = unprovisionedBuckets(await provisionBucketsFromAst(parsed, storageApiUrl, serviceRoleKey))
  if (left !== null) postApplyFailed(left)
  return left !== null
}

/**
 * The service-role key for the project's own stack: one the shell exported, as that stack accepts
 * it, else the key that stack was configured with. Docker and native dev both run with the
 * project's own `JWT_SECRET` from `.env`, so the key comes from there for either. Signing one with
 * the published dev secret was refused by every stack with a secret of its own.
 */
export function localServiceRoleKey(config: SupatypeProjectConfig): string | undefined {
  const explicit = shellServiceRoleKey(process.cwd())
  if (explicit) return explicit
  if (config.server.mode !== "dev") return undefined
  return devApiKeys(process.cwd()).serviceRoleKey
}

/**
 * Studio's admin config, written. Returns the engine's document as it came, before the project's
 * roles and name are merged in, for the model details the app reads.
 */
async function writeLocalAdminConfig(ast: unknown, config: SupatypeProjectConfig): Promise<EngineAdminDocument> {
  const cwd = process.cwd()
  const dir = join(cwd, ".supatype")
  mkdirSync(dir, { recursive: true })
  const engineAdmin = await fetchAdminDocument(ast)
  writeFileSync(join(dir, "admin-config.json"), `${JSON.stringify(withAdminRoles(engineAdmin, config), null, 2)}\n`)
  return engineAdmin
}

/** What a failed check of the push does: the command prints and exits, the MCP tool throws. */
export type PreflightFail = (message: string, hints: string[], opts?: FatalOptions) => never

/**
 * The checks a push makes of the project before it reads or changes anything: hooks and validators
 * resolve, service-role grants name real functions, the pinned engine understands the schema, and
 * every preview address can open. `fail` says what a failed check does. Returns the manifest maps the
 * project's definitions and schema give, which the push carries to every later step so the definitions
 * are loaded once.
 */
export function assertPushPreflight(cwd: string, config: SupatypeProjectConfig, ast: ExtractedSchemaAstV2, fail: PreflightFail): ProjectMaps {
  assertModelHooksResolve(cwd, config, ast, fail)
  assertServiceRoleGrantsResolve(cwd, config, fail)
  assertScheduleFunctionsResolve(cwd, config, fail)
  assertQueueHandlersResolve(cwd, config, ast, fail)
  assertFunctionSettingsResolve(cwd, config, fail)
  const maps = assertIntegrationsValid(cwd, config, ast, fail)
  warnEmailsNotSent(ast)
  assertEngineSupportsSchema(ast, pinnedVersion("engine", config))
  assertPreviewAddressesResolve(config, fail)
  assertPatternsValid(config, ast, fail)
  for (const warning of previewPlaceholderWarnings(config, ast)) warn(warning)
  return maps
}

/**
 * Stop the push when a preview address could never open.
 *
 * Refused here rather than left to fail later, because later means in front of whoever was sent the
 * link, not in front of whoever configured it.
 */
function assertPreviewAddressesResolve(config: SupatypeProjectConfig, fail: PreflightFail): void {
  const models = modelsWithUnresolvablePreview(config)
  if (models.length === 0) return
  fail(unresolvablePreviewMessage(models), [
    'Give an absolute URL: urlPattern: "https://example.com/preview/{slug}"',
    'Or set app.mode to "static" or "proxy", if this deployment should serve the app.',
  ])
}

/**
 * Stop the push when `admin.patterns` names something the schema does not have.
 *
 * A pattern is inserted by Studio with no further check, so a block type or field that does not
 * exist would put a block in the record that the database then refuses, in front of the editor.
 */
function assertPatternsValid(config: SupatypeProjectConfig, ast: ExtractedSchemaAstV2, fail: PreflightFail): void {
  const problems = patternProblems(config, ast)
  if (problems.length === 0) return
  fail("admin.patterns names a block type, field or target the schema does not have.", problems, {
    brand: { intro: "Push" },
  })
}

/**
 * Stop the push when a declared hook names a function that is not there.
 *
 * A hook is only enforcement if it runs. A typo'd name would extract cleanly, reach the manifest, and
 * then never fire: so the write it was meant to validate would succeed and look fine. Cheaper to
 * fail here, naming the directory searched.
 */
/**
 * Refuse a push whose `functions.serviceRole` names a function that does not exist.
 *
 * The grant fails closed, which is the safe direction and the invisible one: the function reads no key
 * at runtime, in a deploy that reported success. A warning is printed for an entry that is merely
 * redundant, since a reader would reasonably assume the line is what does the granting.
 */
function assertServiceRoleGrantsResolve(cwd: string, config: SupatypeProjectConfig, fail: PreflightFail): void {
  const problems = checkServiceRoleRoutes(config, cwd)
  for (const warning of problems.warnings) plain(warning)
  const lines = serviceRoleProblemLines(problems)
  if (lines.length === 0) return
  fail("functions.serviceRole names a function that does not exist.", lines, {
    brand: { intro: "Push" },
  })
}

function assertModelHooksResolve(cwd: string, config: SupatypeProjectConfig, ast: unknown, fail: PreflightFail): void {
  const dir = hooksPathFromProject(config, cwd)

  const problems = validateModelHooks(ast, dir, cwd)
  if (problems.length > 0) {
    fail("A model declares a hook whose function does not exist.", problems, {
      brand: { intro: "Push" },
    })
  }

  // Reported separately from hooks, because the fix is different: a missing validator means a field
  // nobody is checking, and the message should say so rather than talk about lifecycle events.
  const validatorProblems = validateModelValidators(ast, dir, cwd)
  if (validatorProblems.length > 0) {
    fail(
      "A model declares a field validator whose function does not exist, so that field would be " +
        "written unchecked.",
      validatorProblems,
      { brand: { intro: "Push" } },
    )
  }
}

/**
 * Stop the push when an integration definition does not compile, or a model fed by one fails its
 * checks (unknown integration or column, a missing unique index, a map that does not cover the same
 * columns). The warnings of a push that goes ahead are printed here, once.
 */
function assertIntegrationsValid(cwd: string, config: SupatypeProjectConfig, ast: unknown, fail: PreflightFail): ProjectMaps {
  try {
    const built = buildIntegrationMaps(cwd, config, ast)
    for (const warning of built.warnings) warn(warning)
    return built.maps
  } catch (err) {
    const lines = integrationProblemLines(err)
    if (lines === undefined) throw err
    return fail("The project's integrations are not valid.", lines, { brand: { intro: "Push" } })
  }
}

/**
 * Stop the push when a timed job in `schedules` calls an edge function that is not in the functions
 * folder. A job is called as the app calls the function, so a missing one would fail on every run, in a
 * push that reported success. Deploying the function is `supatype functions deploy`, not this push.
 */
function assertScheduleFunctionsResolve(cwd: string, config: SupatypeProjectConfig, fail: PreflightFail): void {
  const problems = validateScheduleFunctions(config, functionsPathCandidatesFromProject(config, cwd), cwd)
  if (problems.length === 0) return
  fail("A timed job in `schedules` calls a function that does not exist.", problems, { brand: { intro: "Push" } })
}

/** Stop the push when a queue's `handler.function` is not an edge function, as for a timed job. */
function assertQueueHandlersResolve(cwd: string, config: SupatypeProjectConfig, ast: ExtractedSchemaAstV2, fail: PreflightFail): void {
  const problems = validateQueueHandlers(ast.queues, functionsPathCandidatesFromProject(config, cwd), cwd)
  if (problems.length === 0) return
  fail("A queue's handler names a function that does not exist.", problems, { brand: { intro: "Push" } })
}

/**
 * Stop the push when `functions.settings` names a function that is not in the functions folder: the
 * function it meant would keep the project's CORS list, in a push that reported success.
 */
function assertFunctionSettingsResolve(cwd: string, config: SupatypeProjectConfig, fail: PreflightFail): void {
  const problems = validateFunctionSettingsFunctions(config, functionsPathCandidatesFromProject(config, cwd), cwd)
  if (problems.length === 0) return
  fail("`functions.settings` names a function that does not exist.", problems, { brand: { intro: "Push" } })
}
