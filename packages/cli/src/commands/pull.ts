import { requireLocalStack } from "../local-stack-guard.js"
import type { Command } from "commander"
import { writeFileSync } from "node:fs"
import { loadConfig } from "../config.js"
import { schemaPathFromProject } from "../project-config.js"
import { capabilitiesIn, engineRequestIn, stackEngine } from "../stack-engine.js"
import { isDatabaseStateJson } from "../engine-answers.js"
import { resolveHostEngineDatabaseUrl } from "../dev-compose.js"
import { databaseStateToSchemaScaffold, type DatabaseStateJson } from "../pull-utils.js"
import { info, plain } from "../ui/messages.js"

export function registerPull(program: Command): void {
  program
    .command("pull")
    .description("Scaffold schema/index.ts from live database introspection (draft, review before push)")
    .option("--connection <url>", "Database connection URL (overrides config)")
    .option("--out <path>", "Write scaffold to file (default: stdout)")
    .option("--dry-run", "Print scaffold to stdout without writing files")
    .option("--deployed", "Supatype Cloud: write what the hosted MCP or another agent deployed (schema, hooks, functions) into this project")
    .option("--env <name>", "With --deployed: the environment to read, as for push")
    .option("--force", "With --deployed: overwrite files here that differ")
    .action(async (opts: { connection?: string; out?: string; dryRun?: boolean; deployed?: boolean; env?: string; force?: boolean }) => {
      const cwd = process.cwd()
      if (opts.deployed === true) {
        const { pullDeployed } = await import("../pull-deployed-command.js")
        await pullDeployed(cwd, { ...(opts.env !== undefined && { env: opts.env }), force: opts.force === true })
        return
      }
      const config = loadConfig(cwd)
      requireLocalStack(cwd, config, "pull", { connection: opts.connection, direct: true })
      const connection = await resolveHostEngineDatabaseUrl(cwd, config, opts.connection)
      const pgSchema = config.schema?.pg_schema ?? "public"

      const engine = await stackEngine(cwd, config, opts.connection, connection)

      info("Introspecting database...")
      const state = await engineRequestIn(
        engine,
        "/introspect",
        { database_url: connection, schema: pgSchema },
        isDatabaseStateJson,
      )

      // Identity, generated and serial columns are drafted as such only for an engine that reads them.
      const identityColumns = (await capabilitiesIn(engine)).features.has("identity_columns")
      const scaffold = databaseStateToSchemaScaffold(state, { identityColumns })
      const defaultOut = schemaPathFromProject(config, cwd)

      if (opts.dryRun || !opts.out) {
        plain(scaffold)
        if (!opts.dryRun && !opts.out) {
          info("(draft printed to stdout, use --out to write a file)")
        }
        return
      }

      writeFileSync(opts.out ?? defaultOut, scaffold, "utf8")
      info(`Wrote draft schema to ${opts.out ?? defaultOut}`)
      info("Review access rules and relations, then run `supatype generate`.")
    })
}
