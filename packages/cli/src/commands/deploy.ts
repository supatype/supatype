/**
 * Deploy commands:
 *   supatype deploy: Supatype Cloud by default (linked via supatype link), else platform projectRef; use --local for engine + DB
 *   supatype deploy --local: push schema via local engine + optional static app to .supatype/static
 *   supatype deploy --app-only: only build & deploy the static site
 *   supatype deploy --schema-only: only push schema changes
 *   supatype deploy --skip-build: deploy existing build output (no build step)
 *   supatype deploy --preview: deploy to a preview URL (self-hosted links only; Cloud refuses it for now)
 *   supatype deploy rollback: roll back to previous deployment
 *   supatype deploy status: show current deployment info
 *   supatype deploy logs <version>, show build logs
 */

import { withPublishing } from "../model-versioning.js"
import type { Command } from "commander"
import { existsSync, readdirSync, readFileSync, statSync, mkdirSync, cpSync } from "node:fs"
import { join, relative } from "node:path"
import { loadConfig, loadSchemaAst } from "../config.js"
import { pgSchema, schemaPathFromProject, type SupatypeProjectConfig } from "../project-config.js"
import { resolveHostDatabaseUrl } from "../host-database.js"
import { deploySchemaToLinkedProject } from "./cloud.js"
import { loadProjectLink, type ProjectLink } from "../link.js"
import { resolveTarget, targetSchemaPush, type DeployTarget } from "../resolve-target.js"
import { targetFetch } from "../target-client.js"
import { isNumber, isShape, isString, nullable, optional, readJson, type Guard } from "@supatype/shared"
import type { ComposeEngine, DiffResult } from "../engine-client.js"
import { engineRequestIn, requireEngineFeaturesIn, stackEngine } from "../stack-engine.js"
import { isDiffResult } from "../engine-answers.js"
import { confirmDeployChanges } from "../deploy-consent.js"
import { consentChanges, formatSecurityDrift, plannedChanges, securityDrift } from "../diff-output.js"
import { OVERWRITE_DRIFT_NEED } from "../engine-ownership-gate.js"
import {
  resolveAppConfig,
  validateStaticMode,
  validateBuildOutput,
  spaIndexError,
  detectPackageManager,
  type ResolvedAppConfig,
} from "../app/framework.js"
import { commandSpawn, withProjectBins } from "../build-spawn.js"
import { installCommand, type InstallCommand } from "../init-setup-steps.js"
import { fatalError } from "../ui/fatal.js"
import { BuildRefused } from "../build-refused.js"
import { siteBuildEnv } from "../site-build-env.js"
import { publicValueCount } from "../site-public-env.js"
import { describeFrontendSources } from "../frontend-values.js"
import { deploySite, formatSiteSize, overPlanLines } from "../site-deploy.js"
import { rebuildIdFrom } from "../site-rebuild-id.js"
import { errorMessage } from "../error-message.js"
import { syncFeatureHandlers } from "../feature-handlers.js"
import { finishDirectApply } from "../hooks-worker-reload.js"
import { spawnSync } from "node:child_process"
import { error, info, plain, step, warn } from "../ui/messages.js"
import { responseFailureText } from "../error-message.js"
import { withSpinner } from "../ui/progress.js"
import { printPushWarnings, type EnginePushResult } from "../engine-push-output.js"
import { buildSchemaSourcesPayload } from "../schema-sources.js"
import { checkStalePush, expectationOf, readPushHistory, rememberPush } from "../stale-push.js"
import { explainingRefusal } from "../push-refusal.js"

/**
 * Plan 3.5: a deploy never asks, so access changed outside Supatype is put back only with
 * `--overwrite-drift`. The refusal names each object, or undefined when the deploy may go ahead.
 */
export function deploySecurityDriftRefusal(
  diff: Pick<DiffResult, "reconcile">,
  overwriteDrift: boolean,
): string | undefined {
  if (overwriteDrift) return undefined
  const drifted = securityDrift(diff)
  if (drifted.length === 0) return undefined
  return [
    `${drifted.length} object(s) that decide who may read or write were changed outside Supatype:`,
    "",
    ...formatSecurityDrift(drifted),
    "",
    "Nothing was deployed. Review this with `supatype push`, or pass --overwrite-drift to put Supatype's definitions back.",
  ].join("\n")
}

/**
 * The environment `deploy` builds the app in: this process's, the app's own `build.env`, and the
 * deployment's API URL and anon key under every front-end name, through the resolver `supatype
 * build` uses (frontend-values.ts), which reads `build.env` first. Never the service role key.
 * Throws a {@link BuildRefused} when either value is missing, or when Cloud holds public values set
 * in Studio and cannot hand them over. The site's public values
 * (`build.publicEnv`, and what Studio set) go in under every prefix too.
 *
 * It used to set the URL copies only, from the control plane's address rather than the project's,
 * and no anon key, so a deployed app rendered a blank page.
 */
export async function deployBuildEnv(
  cwd: string,
  opts: { env: string; appEnv: Record<string, string>; allowLocal?: boolean },
): Promise<NodeJS.ProcessEnv> {
  const buildEnv: NodeJS.ProcessEnv = { ...process.env, ...opts.appEnv }
  const built = await siteBuildEnv(cwd, { env: opts.env, allowLocal: opts.allowLocal, shell: buildEnv, command: "supatype deploy" })
  info(`Building with the ${describeFrontendSources(built.frontend)}`)
  if (built.publicCount > 0) info(`Building with ${publicValueCount(built.publicCount)}`)
  return { ...buildEnv, ...built.vars }
}

/**
 * Run `program` in `dir` with `env`, and stop the deploy saying `outcome.failure` when it does not
 * succeed. Both callers go through cmd.exe on Windows, where `npm` and `pnpm` are `.cmd` files Node
 * will not start without a shell.
 */
function runDeployStep(
  dir: string,
  program: InstallCommand,
  env: NodeJS.ProcessEnv,
  outcome: { timeoutMs: number; failure: string },
): void {
  const result = spawnSync(program.file, program.args, { cwd: dir, stdio: "inherit", env, shell: program.shell, timeout: outcome.timeoutMs })
  if (result.status !== 0) fatalError(outcome.failure)
}

/** Install the app's dependencies and build it with the deployment's front-end values ({@link deployBuildEnv}). */
async function installAndBuild(
  cwd: string,
  appConfig: ResolvedAppConfig,
  opts: { env: string; allowLocal: boolean },
): Promise<void> {
  let buildEnv: NodeJS.ProcessEnv
  try {
    buildEnv = await deployBuildEnv(cwd, { ...opts, appEnv: appConfig.env })
  } catch (err) {
    if (!(err instanceof BuildRefused)) throw err
    fatalError(err.message)
  }
  const pm = detectPackageManager(appConfig.directory)
  info(`Installing dependencies (${pm})...`)
  runDeployStep(appConfig.directory, installCommand(pm), buildEnv, { timeoutMs: 5 * 60 * 1000, failure: "Dependency installation failed." })
  plain("\nBuilding...")
  runAppBuild(appConfig, buildEnv)
}

/**
 * Run the app's build command in its directory. The framework defaults (`vite build`, `astro build`)
 * name binaries that live in `node_modules/.bin`, which only a package manager puts on PATH, so the
 * app's own `.bin` and every one above it (a monorepo root's) are put there, as `npm run` does.
 */
/**
 * What `supatype deploy` says when it has no app to deploy because the config has no `build` section.
 * Without it the command printed nothing and exited 0. `--skip-build` also skips the schema step, so
 * it says so rather than leave "nothing was deployed" ambiguous.
 */
export function noBuildSectionMessage(
  app: Pick<SupatypeProjectConfig["app"], "mode" | "static_dir">,
  skipBuild: boolean,
): string {
  const dir = app.static_dir?.trim()
  const line = app.mode === "static" && dir
    ? `build: { framework: "static", directory: ${JSON.stringify(dir)} }`
    : `build: { framework: "vite" }`
  const skipped = skipBuild ? " The schema step was also skipped by --skip-build." : ""
  return (
    "No app was deployed: supatype.config.ts has no `build` section." + skipped +
    ` To deploy your app, add one, for example: ${line}`
  )
}

export function runAppBuild(appConfig: Pick<ResolvedAppConfig, "directory" | "buildCommand">, env: NodeJS.ProcessEnv): void {
  const argv = appConfig.buildCommand.split(" ").filter((part) => part !== "")
  runDeployStep(appConfig.directory, commandSpawn(argv), withProjectBins(env, appConfig.directory), { timeoutMs: 10 * 60 * 1000, failure: "Build failed." })
}

/** The largest site `deploy --local` or a self-hosted link copies, which no server checks. */
const SELF_HOST_MAX_SITE_MB = 500

/**
 * Cloud does not host previews yet, so `deploy --preview` against a Cloud link is refused, before
 * the config is read or anything is built. Undefined when the deploy may go ahead.
 */
export function cloudPreviewRefusal(
  link: Pick<ProjectLink, "kind"> | null,
  opts: { preview?: boolean | undefined; local?: boolean | undefined; schemaOnly?: boolean | undefined },
): string | undefined {
  if (opts.preview !== true || opts.local === true || opts.schemaOnly === true || link?.kind !== "cloud") return undefined
  return "Previews are not available on Supatype Cloud yet. Run `supatype deploy` without --preview to deploy to production."
}

/** The database `deploy --local` pushes to, with the project's engine image when it runs there. */
function localDeployTarget(databaseUrl: string, engine: ComposeEngine | undefined): DeployTarget {
  const direct = { mode: "direct", environment: "local", projectRef: "", apiBaseUrl: "", apiPrefix: "/platform/v1", link: null } as const
  return { ...direct, databaseUrl, ...(engine !== undefined && { compose: engine }) }
}

export function registerDeploy(program: Command): void {
  const deploy = program
    .command("deploy")
    .description(
      "Deploy schema and app, Supatype Cloud by default when linked (`supatype link`); pass --local for engine + your database",
    )
    .option("--local", "Use local schema engine and database_url from config (skip cloud control plane)")
    .option("--environment <name>", "Target environment when linked", "production")
    .option("--env <name>", "Alias for --environment")
    .option("--app-only", "Skip schema push, only deploy the static site")
    .option("--schema-only", "Skip app build, only push schema changes")
    .option("--skip-build", "Deploy existing build output without building")
    .option("--preview", "Deploy to a temporary preview URL")
    .option("--yes", "Apply schema changes that lose data, fill existing rows, widen access or lock a large table without asking")
    .option(
      "--overwrite-drift",
      "Put back policies, grants, labels and RLS changed outside Supatype; without it the deploy refuses",
    )
    .option(
      "--force-over-newer",
      "Deploy even though the target's newest push has schema changes this branch does not, undoing them",
    )
    .option("--allow-local", "Build the app against a local stack's address, which a deploy otherwise refuses")
    .option(
      "--reset-auth-overrides",
      "Supatype Cloud: drop the auth settings saved in Studio so the config's apply in full",
    )
    .action(async (opts: {
      resetAuthOverrides?: boolean
      local?: boolean
      environment?: string
      env?: string
      appOnly?: boolean
      schemaOnly?: boolean
      skipBuild?: boolean
      preview?: boolean
      yes?: boolean
      overwriteDrift?: boolean
      forceOverNewer?: boolean
      allowLocal?: boolean
    }) => {
      const cwd = process.cwd()
      const link = loadProjectLink(cwd)
      const previewRefused = cloudPreviewRefusal(link, opts)
      if (previewRefused) {
        error(previewRefused)
        process.exit(1)
      }
      const config = loadConfig(cwd, { local: false })
      // Before any push, which looks for the handlers on disk. A linked one reads the schema itself.
      if (!opts.appOnly && !opts.skipBuild) for (const line of syncFeatureHandlers(cwd, config)) info(line)
      const rebuildId = rebuildIdOrExit(process.env)
      const envName = opts.env ?? opts.environment ?? "production"
      // A linked deploy is checked against the server it pushes to (`targetSchemaPush`), a local one
      // against the engine binary, before either sends the flag.
      const overwriteDrift = opts.overwriteDrift ?? false
      const resetAuthOverrides = opts.resetAuthOverrides ?? false
      const forceOverNewer = opts.forceOverNewer ?? false

      const yes = opts.yes ?? false

      let schemaDone = false

      if (
        !opts.local &&
        link &&
        !opts.appOnly &&
        !opts.skipBuild
      ) {
        await explainingRefusal("supatype deploy", () => deploySchemaToLinkedProject(cwd, envName, { yes, overwriteDrift, resetAuthOverrides, forceOverNewer }))
        schemaDone = true
        if (opts.schemaOnly) {
          return
        }
      }

      // Step 1: Schema push (unless --app-only or --skip-build, or already done via cloud.json)
      if (!opts.appOnly && !opts.skipBuild && !schemaDone) {
        const ast = withPublishing(loadSchemaAst(schemaPathFromProject(config, cwd), cwd), config)

        if (opts.local) {
          step("Schema Push (local)")
          const databaseUrl = resolveHostDatabaseUrl(cwd, config, { allowDerived: true }).dsn
          const engine = await stackEngine(cwd, config, undefined, databaseUrl)
          if (overwriteDrift) await requireEngineFeaturesIn(engine, [OVERWRITE_DRIFT_NEED])

          const target = localDeployTarget(databaseUrl, engine)
          const history = await readPushHistory(config, target)
          const diff = await engineRequestIn(
            engine,
            "/diff",
            { ast, database_url: databaseUrl, schema: pgSchema(config) },
            isDiffResult,
          )

          const changes = plannedChanges(diff)
          const refusal = deploySecurityDriftRefusal(diff, overwriteDrift)
          if (refusal) {
            error(refusal)
            process.exit(1)
          }

          if (changes.length > 0 || consentChanges(diff).length > 0) {
            const stale = forceOverNewer ? undefined : await checkStalePush(cwd, config, target, history)
            if (stale?.kind === "stale") {
              error(stale.message)
              process.exit(1)
            }
            if (stale?.kind === "unchecked") warn(stale.message)
            if (!yes) await confirmDeployChanges(cwd, diff, "supatype deploy --local")
            info(`${changes.length} schema change(s) to apply.`)
            const schemaSources = buildSchemaSourcesPayload(cwd)
            const result = await explainingRefusal("supatype deploy --local", () =>
              targetSchemaPush(target, ast, { cwd, force: true, schema: pgSchema(config), schemaSources, overwriteDrift, expect: expectationOf(history) }),
            )
            if (result.name !== undefined && schemaSources) await rememberPush(cwd, result.name, schemaSources.gz)
            info("Schema changes applied.")
            printPushWarnings(result)
          } else {
            info("Schema is up to date.")
          }
          await finishDirectApply(cwd, config, ast, databaseUrl)
        } else {
          error(
            "Not linked to Supatype Cloud. Run: supatype link\n" +
              "Or deploy against your own database: supatype deploy --local",
          )
          process.exit(1)
        }
      }

      // Step 2: App build & deploy (unless --schema-only)
      if (!opts.schemaOnly) {
        if (!config.build) {
          if (opts.appOnly) {
            error("No build section found in supatype.config.ts")
            process.exit(1)
          }
          info(noBuildSectionMessage(config.app, opts.skipBuild === true))
          return
        }

        step("App Build & Deploy")
        const appConfig = resolveAppConfig(config.build, cwd)

        // Validate static mode
        const staticError = validateStaticMode(appConfig.framework, appConfig.directory)
        if (staticError) {
          error(staticError)
          process.exit(1)
        }

        // Build step
        if (!opts.skipBuild && appConfig.buildCommand) {
          info(`Framework: ${appConfig.framework}`)
          info(`Build command: ${appConfig.buildCommand}`)
          info(`Output directory: ${appConfig.outputDirectory}`)
          plain()

          await installAndBuild(cwd, appConfig, { env: envName, allowLocal: opts.allowLocal === true })
        }

        // Validate build output. Cloud applies its own tier limit and answers 413 when a site is over it.
        const toCloud = link?.kind === "cloud" && !opts.local
        const validationError = validateBuildOutput(appConfig.outputDirectory, toCloud ? undefined : SELF_HOST_MAX_SITE_MB)
        if (validationError) {
          error(validationError)
          process.exit(1)
        }

        const spaError = spaIndexError(appConfig.outputDirectory, appConfig.spa)
        if (spaError) {
          error(spaError)
          process.exit(1)
        }

        // Deploy (--local never uploads to cloud, even if linked)
        let url: string | undefined
        if (link && !opts.local) {
          url = await deployStaticSite(cwd, appConfig.outputDirectory, {
            preview: opts.preview ?? false,
            env: envName,
            spa: appConfig.spa,
            spaFromConfig: config.build.spa !== undefined,
            rebuildId,
          })
        } else {
          deploySelfHost(appConfig.outputDirectory, cwd)
        }

        info("Deployment complete!")
        if (url !== undefined) info(`URL: ${url}`)
      }
    })

  // supatype deploy rollback
  deploy
    .command("rollback")
    .description("Roll back to the previous static site deployment")
    .option("--env <name>", "Target environment when linked")
    .option("--to <id>", "Roll back to a specific deployment id or version")
    .action(async (opts: { env?: string; to?: string }) => {
      const cwd = process.cwd()
      const link = loadProjectLink(cwd)
      if (!link) {
        error("Not linked to a project. Rollback requires a linked target.")
        process.exit(1)
      }

      const target = resolveTarget(cwd, { env: opts.env })
      const body = opts.to ? { to: opts.to } : undefined
      const data = await targetFetch(
        target.apiBaseUrl,
        target.apiPrefix,
        {
          method: "POST",
          path: `/projects/${target.projectRef}/deployments/rollback`,
          body,
          token: target.token!,
          orgId: target.orgId,
          environment: target.mode === "cloud" ? target.environment : undefined,
        },
        isShape({ version: optional(nullable(isString)), url: optional(nullable(isString)) }),
      )

      info(`Rolled back to deployment ${data.version ?? "previous"}.`)
      if (data.url) info(`URL: ${data.url}`)
    })

  // supatype deploy status
  deploy
    .command("status")
    .description("Show current deployment status")
    .option("--env <name>", "Target environment when linked")
    .action(async (opts: { env?: string }) => {
      const cwd = process.cwd()
      const link = loadProjectLink(cwd)
      if (!link) {
        error("Not linked to a project.")
        process.exit(1)
      }

      const target = resolveTarget(cwd, { env: opts.env })
      const data = await targetFetch(
        target.apiBaseUrl,
        target.apiPrefix,
        {
          method: "GET",
          path: `/projects/${target.projectRef}/deployments/current`,
          token: target.token!,
          orgId: target.orgId,
          environment: target.mode === "cloud" ? target.environment : undefined,
        },
        nullable(isCurrentDeployment),
      )

      if (!data) {
        info("No active deployment found.")
        return
      }

      printDeploymentStatus(data)
    })

  // supatype deploy logs <version>
  deploy
    .command("logs [version]")
    .description("Show build logs for a deployment")
    .option("--env <name>", "Target environment when linked")
    .action(async (version: string | undefined, opts: { env?: string }) => {
      const cwd = process.cwd()
      const link = loadProjectLink(cwd)
      if (!link) {
        error("Not linked to a project.")
        process.exit(1)
      }

      const target = resolveTarget(cwd, { env: opts.env })
      const versionPath = version ? `/${version}` : "/current"
      const data = await targetFetch(
        target.apiBaseUrl,
        target.apiPrefix,
        {
          method: "GET",
          path: `/projects/${target.projectRef}/deployments${versionPath}/logs`,
          token: target.token!,
          orgId: target.orgId,
          environment: target.mode === "cloud" ? target.environment : undefined,
        },
        isShape({ logs: optional(nullable(isString)) }),
      )

      plain(data.logs ?? "(no logs)")
    })
}

/** The deployment `deploy status` describes; every field is shown only when present. */
const isCurrentDeployment = isShape({
  version: optional(nullable(isString)),
  id: optional(nullable(isString)),
  timestamp: optional(nullable(isString)),
  createdAt: optional(nullable(isString)),
  size: optional(nullable(isNumber)),
  buildDuration: optional(nullable(isNumber)),
  url: optional(nullable(isString)),
  status: optional(nullable(isString)),
  planBytes: optional(nullable(isNumber)),
  overSince: optional(nullable(isString)),
  goodwillEndsAt: optional(nullable(isString)),
})

type CurrentDeployment = typeof isCurrentDeployment extends Guard<infer T> ? T : never

/** The size line: against the plan when the server says what the plan is. */
function sizeLine(size: number, planBytes: number | null | undefined): string {
  if (planBytes) return `Size: ${formatSiteSize(size)} of ${formatSiteSize(planBytes)} plan`
  return `Size: ${formatSiteSize(size)}`
}

function printDeploymentStatus(data: CurrentDeployment): void {
  if (data.url) info(`URL: ${data.url}`)
  info(`Deployment: ${data.version ?? data.id ?? "unknown"}`)
  info(`Status: ${data.status ?? "live"}`)
  if (data.timestamp ?? data.createdAt) info(`Deployed: ${data.timestamp ?? data.createdAt}`)
  if (data.size) info(sizeLine(data.size, data.planBytes))
  if (data.buildDuration) info(`Build duration: ${data.buildDuration}s`)
  if (data.size && data.planBytes && data.goodwillEndsAt) {
    for (const line of overPlanLines(data.size, data.planBytes, data.goodwillEndsAt)) warn(line)
  }
}

/** The rebuild id the CI run was started with, or undefined; one that is not a UUID stops the deploy before anything runs. */
function rebuildIdOrExit(environment: Readonly<Record<string, string | undefined>>): string | undefined {
  try {
    return rebuildIdFrom(environment)
  } catch (err) {
    error(errorMessage(err))
    process.exit(1)
  }
}

async function deployStaticSite(
  cwd: string,
  outputDir: string,
  opts: { preview?: boolean; env?: string; spa: boolean; spaFromConfig: boolean; rebuildId?: string | undefined },
): Promise<string> {
  const target = resolveTarget(cwd, { env: opts.env })
  const token = target.token
  if (!token) {
    throw new Error("No token for linked target. Re-run supatype link --token ...")
  }

  info("Uploading build artifacts...")

  if (target.apiPrefix === "/platform/v1") {
    const files = collectFiles(outputDir, outputDir)
    info(`${files.length} files to upload (${formatSiteSize(files.reduce((s, f) => s + f.size, 0))})`)
    const filePayload = files.map((f) => ({
      path: f.relativePath,
      content: readFileSync(f.absolutePath).toString("base64"),
      encoding: "base64",
    }))

    const created = await targetFetch(
      target.apiBaseUrl,
      target.apiPrefix,
      {
        method: "POST",
        path: `/projects/${target.projectRef}/deployments`,
        body: { preview: opts.preview ?? false, ...(opts.rebuildId !== undefined && { rebuildId: opts.rebuildId }), files: filePayload },
        token,
        orgId: target.orgId,
      },
      isShape({ id: isString }),
    )

    await targetFetch(
      target.apiBaseUrl,
      target.apiPrefix,
      {
        method: "POST",
        path: `/projects/${target.projectRef}/deployments/${created.id}/finalize`,
        token,
        orgId: target.orgId,
      },
    )
    return opts.preview ? `${target.apiBaseUrl}/preview` : target.apiBaseUrl
  }

  const deployed = await deploySite(
    { apiBaseUrl: target.apiBaseUrl, projectRef: target.projectRef, token, orgId: target.orgId, environment: target.environment },
    outputDir,
    { spa: opts.spa, spaFromConfig: opts.spaFromConfig, preview: opts.preview ?? false, rebuildId: opts.rebuildId },
  )
  return deployed.url
}

function deploySelfHost(outputDir: string, cwd: string): void {
  const servingDir = join(cwd, ".supatype", "static")
  mkdirSync(servingDir, { recursive: true })
  cpSync(outputDir, servingDir, { recursive: true })
  info(`Static files deployed to ${servingDir}`)
}

interface FileEntry {
  absolutePath: string
  relativePath: string
  size: number
}

function collectFiles(dir: string, baseDir: string): FileEntry[] {
  const files: FileEntry[] = []

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name)
    if (entry.isFile()) {
      files.push({
        absolutePath: fullPath,
        relativePath: relative(baseDir, fullPath).replace(/\\/g, "/"),
        size: statSync(fullPath).size,
      })
    } else if (entry.isDirectory()) {
      files.push(...collectFiles(fullPath, baseDir))
    }
  }
  return files
}
