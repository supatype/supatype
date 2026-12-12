import { withPublishing } from "../model-versioning.js"
import type { ExtractedSchemaAstV2 } from "@supatype/schema-extract/schema-ast-v2"
import type { Command } from "commander"
import { requireLocalStack } from "../local-stack-guard.js"
import { loadConfig, loadSchemaAst } from "../config.js"
import { resolveRuntimeProvider, schemaPathFromProject, type SupatypeProjectConfig } from "../project-config.js"
import { printDiffOperations, printDiffWarnings } from "../diff-output.js"
import { printRoleAccess } from "../diff-access.js"
import { printChannelChanges } from "../diff-channels.js"
import { manifestMcpApp } from "@supatype/schema-extract/mcp-app-manifest"
import { printExposureChanges, readPushedMcpApp } from "../mcp-app-report.js"
import type { DiffResult } from "../engine-client.js"
import { resolveTarget, targetSchemaDiff, schemaPgSchema, type DeployTarget } from "../resolve-target.js"
import { loadProjectLink } from "../link.js"
import { withSpinner } from "../ui/progress.js"
import { printPlanSql, type PlanSqlSource } from "../plan-sql.js"

/** The options a diff is computed with, whichever front end asked for it. */
export interface DiffOptions {
  connection?: string
  env?: string
  direct?: boolean
  /** `--sql`: after the change list, the SQL a push would apply. */
  sql?: boolean
}

/** A diff and the target it was read from, which says whether the SQL can be written for it. */
interface TargetDiff {
  diff: DiffResult
  target: PlanSqlSource["target"]
}

/** Runs one step of the work. The command shows a spinner for it; the MCP server runs it silent. */
export type DiffStep = <T>(message: string, task: () => Promise<T>) => Promise<T>

/** A step that only runs the task: stdout belongs to the protocol while the MCP server runs. */
export const silentStep: DiffStep = (_message, task) => task()

/** Everything a diff worked from, for a caller that goes on to print the SQL. */
export interface ProjectDiff extends TargetDiff {
  cwd: string
  config: SupatypeProjectConfig
  ast: ExtractedSchemaAstV2
}

export function registerDiff(program: Command): void {
  program
    .command("diff")
    .description("Show planned schema changes (operations, not SQL) without applying them; `migrate` prints the SQL")
    .option("--connection <url>", "Database connection URL (overrides config)")
    .option("--env <name>", "Target environment when linked")
    .option("--direct", "Use local engine subprocess")
    .option("--sql", "Also print the SQL a push would apply, as `supatype migrate` writes it")
    .action(async (opts: DiffOptions) => {
      const { diff, target, cwd, config, ast } = await diffProject(process.cwd(), opts, withSpinner)
      printDiff(diff)
      printExposureChanges(readPushedMcpApp(cwd), manifestMcpApp(ast, config))
      if (opts.sql === true) {
        await printPlanSql(diff, { cwd, config, target, ast, schema: schemaPgSchema(cwd), connection: opts.connection })
      }
    })
}

/**
 * The diff of this project's schema against its database, as data. `supatype diff` prints it and the
 * MCP `diff` tool returns it; neither prints from here.
 */
export async function diffProject(cwd: string, opts: DiffOptions, step: DiffStep): Promise<ProjectDiff> {
  const config = loadConfig(cwd)
  requireLocalStack(cwd, config, "diff", opts)
  const ast = await step("Loading schema", async () =>
    withPublishing(loadSchemaAst(schemaPathFromProject(config, cwd), cwd), config),
  )
  const { diff, target } = await computeDiff(cwd, config, ast, opts, step)
  return { diff, target, cwd, config, ast }
}

/** Everything `diff` says about a plan: the engine's warnings, the changes, and each role's access. */
export function printDiff(diff: DiffResult): void {
  printDiffWarnings(diff)
  printDiffOperations(diff)
  printRoleAccess(diff)
  printChannelChanges(diff)
}

/**
 * The plan from wherever this project's database is reached: the linked target, the local stack's
 * server or Docker Compose, or a direct connection.
 */
async function computeDiff(
  cwd: string,
  config: SupatypeProjectConfig,
  ast: unknown,
  opts: DiffOptions,
  step: DiffStep,
): Promise<TargetDiff> {
  const onTarget = async (target: DeployTarget): Promise<TargetDiff> => ({
    diff: await step("Computing diff", () => targetSchemaDiff(target, ast, { schema: schemaPgSchema(cwd) })),
    target,
  })
  const useDirect = opts.direct === true || Boolean(opts.connection)

  if (loadProjectLink(cwd) && !useDirect) return onTarget(resolveTarget(cwd, { env: opts.env }))

  if (!useDirect && resolveRuntimeProvider(config) === "docker") {
    const localTarget = resolveTarget(cwd, { env: opts.env })
    if (localTarget.mode === "local" && localTarget.token) return onTarget(localTarget)
    const { diffSchemaDocker } = await import("../dev-compose.js")
    const diff = await step("Computing diff via Docker Compose", () => diffSchemaDocker(cwd, config))
    return { diff, target: { mode: "local", environment: "local" } }
  }

  return onTarget(resolveTarget(cwd, { env: opts.env, direct: true, connection: opts.connection }))
}
