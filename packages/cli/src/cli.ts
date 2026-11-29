import { Command } from "commander"
import { registerInit } from "./commands/init.js"
import { registerDev } from "./commands/dev.js"
import { registerCache } from "./commands/cache.js"
import { registerUpdate } from "./commands/update.js"
import { registerPg } from "./commands/pg.js"
import { registerPush } from "./commands/push.js"
import { registerDiff } from "./commands/diff.js"
import { registerPull } from "./commands/pull.js"
import { registerDoctor } from "./commands/doctor.js"
import { registerIntrospect } from "./commands/introspect.js"
import { registerAdopt } from "./commands/adopt.js"
import { registerGenerate } from "./commands/generate.js"
import { registerMigrate } from "./commands/migrate.js"
import { registerRename } from "./commands/rename.js"
import { registerSeed } from "./commands/seed.js"
import { registerKeys } from "./commands/keys.js"
import { registerApp } from "./commands/app.js"
import { registerAdd } from "./commands/add.js"
import { registerSelfHost } from "./commands/self-host.js"
import { registerCloud } from "./commands/cloud.js"
import { registerLogin } from "./commands/login.js"
import { registerEngine } from "./commands/engine.js"
import { registerDb } from "./commands/db.js"
import { registerDeploy } from "./commands/deploy.js"
import { registerBuild } from "./commands/build.js"
import { registerSite } from "./commands/site.js"
import { registerStatus } from "./commands/status.js"
import { registerLogs } from "./commands/logs.js"
import { registerMcp } from "./commands/mcp.js"
import { registerAdmin } from "./commands/admin.js"
import { registerFunctions } from "./commands/functions.js"
import { registerSso } from "./commands/sso.js"
import { registerHooks } from "./commands/hooks.js"
import { registerPlugins } from "./commands/plugins.js"
import { registerTypes } from "./commands/types.js"
import { registerMigrateFromV1 } from "./commands/migrate-from-v1.js"
import { registerSelfUpdate } from "./commands/self-update.js"
import { registerInternalCommands } from "./commands/internal.js"
import { cliPackageVersion } from "./cli-package-version.js"
import { registerProjectNameOption } from "./project-name-override.js"
import { reportCliFatal } from "./ui/fatal.js"
import { wrapProgramActionsWithChrome } from "./ui/runtime/command-chrome.js"

/**
 * The root program with what it carries ahead of every command, and nothing more: no command's
 * target is known here, so nothing that belongs to one target (a dev session's local ports and URLs)
 * may be loaded here for all of them (FF-7).
 */
export function rootProgram(): Command {
  const program = new Command()
    .name("supatype")
    .description("Supatype: type-first platform for PostgreSQL")
    .version(cliPackageVersion())
  registerProjectNameOption(program)
  return program
}

export async function run(): Promise<void> {
  const program = rootProgram()
  registerInit(program)
  registerDev(program)
  registerCache(program)
  registerSelfUpdate(program)
  registerInternalCommands(program)
  registerUpdate(program)
  registerPg(program)
  registerPush(program)
  registerDiff(program)
  registerPull(program)
  registerDoctor(program)
  registerIntrospect(program)
  registerAdopt(program)
  registerGenerate(program)
  registerMigrate(program)
  registerRename(program)
  registerSeed(program)
  registerKeys(program)
  registerApp(program)
  registerAdd(program)
  registerSelfHost(program)
  registerLogin(program)
  registerCloud(program)
  registerEngine(program)
  registerDb(program)
  registerDeploy(program)
  registerBuild(program)
  registerStatus(program)
  registerSite(program)
  registerLogs(program)
  registerMcp(program)
  registerAdmin(program)
  registerFunctions(program)
  registerSso(program)
  registerHooks(program)
  registerPlugins(program)
  registerTypes(program)
  registerMigrateFromV1(program)

  wrapProgramActionsWithChrome(program)

  try {
    await program.parseAsync(process.argv)
  } catch (err) {
    reportCliFatal(err)
    process.exit(1)
  }
}
