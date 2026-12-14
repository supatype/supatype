/**
 * `supatype site rebuild [--wait]`, `site rebuilds`, `site rebuild test | resume | init github`:
 * content-triggered rebuilds of the static site. The server decides when a change rebuilds
 * (`site` on a model); these commands press the button by hand, show what happened, and set up the
 * GitHub workflow the request starts.
 *
 * A failure is thrown, and the CLI's top level prints it and exits 1.
 */
import type { Command } from "commander"
import { isFinalSiteRebuild, type SiteRebuildRow } from "@supatype/shared"
import { loadConfig, mainConfigFile } from "../config.js"
import { resolveTarget, type DeployTarget } from "../resolve-target.js"
import { rebuildLine, stateLines, statusWords } from "../site-rebuild-format.js"
import { initGithubWorkflow, WORKFLOW_PATH } from "../site-rebuild-init.js"
import { listRebuilds, requestRebuild, resumeRebuilds, testRebuildTarget, waitForRebuild } from "../site-rebuilds.js"
import { info, plain, warn } from "../ui/messages.js"

export interface RebuildOptions {
  env?: string | undefined
  wait?: boolean | undefined
}

export interface ListOptions {
  env?: string | undefined
  limit?: string | undefined
}

const DEFAULT_LIMIT = 20
const MAX_LIMIT = 200

function targetFor(cwd: string, opts: { env?: string | undefined }): DeployTarget {
  return resolveTarget(cwd, { env: opts.env })
}

/** The `--limit` as a whole number from 1 to 200 (the server's bound). */
export function parseLimit(text: string | undefined): number {
  if (text === undefined) return DEFAULT_LIMIT
  const value = Number(text)
  if (!Number.isInteger(value) || value < 1 || value > MAX_LIMIT) throw new Error(`--limit must be a whole number from 1 to ${MAX_LIMIT}, got ${JSON.stringify(text)}`)
  return value
}

/** How a row that is over leaves the process: a failure or a missing deploy is an error, the rest is not. */
function finish(row: SiteRebuildRow): void {
  if (row.status === "failed" || row.status === "no_deploy") {
    process.exitCode = 1
    warn(`Rebuild ${row.id}: ${statusWords(row.status)}${row.error !== null ? ` (${row.error})` : ""}`)
  }
}

/** Ask for a rebuild now. With `wait`, stay until it is deployed, replaced or has failed. */
export async function rebuildNow(cwd: string, opts: RebuildOptions): Promise<SiteRebuildRow> {
  const target = targetFor(cwd, opts)
  const row = await requestRebuild(target)
  info(`Rebuild ${row.id} requested.`)
  if (opts.wait !== true) return row
  const last = await waitForRebuild(target, row.id, (seen) => info(`${seen.status}: ${statusWords(seen.status)}`))
  if (!isFinalSiteRebuild(last.status)) warn(`Still ${last.status} after waiting. Check \`supatype site rebuilds\` later.`)
  finish(last)
  return last
}

/** Print the trigger's state and its newest rebuilds. */
export async function showRebuilds(cwd: string, opts: ListOptions): Promise<void> {
  const { state, rebuilds } = await listRebuilds(targetFor(cwd, opts), parseLimit(opts.limit))
  for (const line of stateLines(state)) plain(line)
  plain()
  if (rebuilds.length === 0) info("No rebuilds yet.")
  else for (const row of rebuilds) plain(rebuildLine(row))
}

/** Send the target a test request and say how it answered. Sets a failing exit code when it did not accept. */
export async function testTarget(cwd: string, opts: { env?: string | undefined }): Promise<void> {
  const result = await testRebuildTarget(targetFor(cwd, opts))
  const status = result.status === null ? "" : ` (HTTP ${result.status})`
  if (result.outcome === "delivered") info(`The target accepted the test request${status}. No build is started by a test.`)
  else {
    process.exitCode = 1
    warn(`The target ${result.outcome === "retry" ? "did not answer in time" : "refused the test request"}${status}.`)
  }
}

/** Clear the pause the trigger set after repeated failures. */
export async function resumeTrigger(cwd: string, opts: { env?: string | undefined }): Promise<void> {
  await resumeRebuilds(targetFor(cwd, opts))
  info("Rebuilds resumed.")
}

/** The GitHub event the config's target dispatches, so the workflow listens for it. */
function configuredEvent(cwd: string): string | undefined {
  if (mainConfigFile(cwd) === undefined) return undefined
  const target = loadConfig(cwd).build?.rebuild?.target
  return target?.kind === "github" ? target.event : undefined
}

/** Write the GitHub workflow a rebuild request starts. */
export function initGithub(cwd: string, opts: { force?: boolean | undefined }): void {
  const result = initGithubWorkflow(cwd, { event: configuredEvent(cwd), force: opts.force })
  if ("refused" in result) throw new Error(result.refused)
  info(`Wrote ${WORKFLOW_PATH}.`)
  info("Add the repository secret SUPATYPE_ACCESS_TOKEN and the variable SUPATYPE_PROJECT, then push the workflow to the default branch.")
}

const withEnv = (command: Command): Command => command.option("--env <name>", "Environment (default: the link's default)")

export function registerSiteRebuild(site: Command): void {
  const rebuild = withEnv(site.command("rebuild").description("Rebuild the static site now"))
    .option("--wait", "Wait until the rebuild is deployed or has failed")
    .action(async (opts: RebuildOptions) => void (await rebuildNow(process.cwd(), opts)))
  withEnv(rebuild.command("test").description("Send the build target a test request; nothing is stored or built")).action((opts: { env?: string }) =>
    testTarget(process.cwd(), opts),
  )
  withEnv(rebuild.command("resume").description("Resume rebuilds after repeated failures paused them")).action((opts: { env?: string }) =>
    resumeTrigger(process.cwd(), opts),
  )
  rebuild
    .command("init")
    .description("Set up the workflow a rebuild request starts")
    .command("github")
    .description("Write .github/workflows/supatype-content.yml")
    .option("--force", "Replace the file if it exists")
    .action((opts: { force?: boolean }) => initGithub(process.cwd(), opts))
  withEnv(site.command("rebuilds").description("The rebuild trigger's state and its recent rebuilds"))
    .option("--limit <n>", `How many to list (1 to ${MAX_LIMIT}, default ${DEFAULT_LIMIT})`)
    .action((opts: ListOptions) => showRebuilds(process.cwd(), opts))
}
