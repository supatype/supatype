/**
 * `supatype pull --deployed` as a command: the Cloud target chosen the way `push` chooses it, then
 * {@link filesToPull}, the refusal over local changes, and the write.
 */
import { loadConfig } from "./config.js"
import { askProjectOf } from "./deployed-ask.js"
import { fatalError } from "./ui/fatal.js"
import { loadProjectLink } from "./link.js"
import { hooksPathFromProject, preferredFunctionsPathFromProject, projectRootFromConfig, schemaPathFromProject } from "./project-config.js"
import {
  differingMessage,
  filesThatDiffer,
  filesToPull,
  writePulled,
  type PulledFile,
} from "./pull-deployed.js"
import { resolveTarget } from "./resolve-target.js"
import { errorMessage } from "./error-message.js"
import { info, plain } from "./ui/messages.js"
import { dirname, relative, resolve } from "node:path"

/** How many files of each kind were written, as one line. */
function summary(written: readonly PulledFile[]): string {
  const count = (source: PulledFile["source"]) => written.filter((file) => file.source === source).length
  const files = `Wrote ${count("schema")} schema file(s), ${count("hook")} hook file(s) and ${count("function")} function file(s).`
  return count("settings") > 0 ? `${files} Updated supatype.config.ts settings.` : files
}

export async function pullDeployed(cwd: string, opts: { env?: string; force: boolean }): Promise<void> {
  if (loadProjectLink(cwd) === null) return fatalError("`supatype pull --deployed` needs a project linked to Supatype Cloud. Run: supatype link")
  const target = resolveTarget(cwd, { env: opts.env })
  if (target.mode !== "cloud") return fatalError("`supatype pull --deployed` reads from Supatype Cloud, and this project is linked to something else.")
  const config = loadConfig(cwd)
  const roots = {
    project: projectRootFromConfig(config, cwd),
    schema: dirname(schemaPathFromProject(config, cwd)),
    schemaEntry: schemaPathFromProject(config, cwd),
    hooks: hooksPathFromProject(config, cwd),
    functions: preferredFunctionsPathFromProject(config, cwd),
    config: resolve(cwd, "supatype.config.ts"),
  }
  let files: PulledFile[]
  try {
    files = await filesToPull(askProjectOf(target), roots)
  } catch (err) {
    return fatalError(`Could not read what was deployed to ${target.environment}: ${errorMessage(err)}`)
  }
  const differ = opts.force ? [] : filesThatDiffer(files)
  if (differ.length > 0) {
    process.exitCode = 1
    plain(differingMessage(differ, cwd))
    return
  }
  const written = writePulled(files)
  for (const file of written) plain(`  ${relative(cwd, file.absolute)}`)
  info(written.length === 0 ? `Nothing to pull: this project already matches ${target.environment}.` : summary(written))
}
