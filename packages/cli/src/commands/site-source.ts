/**
 * `supatype site source push [--env <name>] [--dir <path>]`: upload the source snapshot Cloud builds
 * the site from.
 */
import type { Command } from "commander"
import { formatSiteSize } from "../site-deploy.js"
import { pushSiteSource, type SiteSourcePushed } from "../site-source.js"
import { info, warn } from "../ui/messages.js"

export interface SourcePushOptions {
  env?: string | undefined
  dir?: string | undefined
}

/** Upload the site source and print what Cloud stored. */
export async function pushSiteSourceCommand(cwd: string, opts: SourcePushOptions): Promise<SiteSourcePushed> {
  const pushed = await pushSiteSource(cwd, opts)
  const sha = pushed.sourceSha256.slice(0, 12)
  info(`Uploaded site source ${sha} (${pushed.fileCount} files, ${formatSiteSize(pushed.compressedBytes)} compressed).`)
  if (pushed.pendingApproval === true) warn("This source is waiting for approval in Studio before production builds use it.")
  else if (pushed.approved === false) warn("The source is stored, but production builds are not approved to use it yet.")
  return pushed
}

export function registerSiteSource(site: Command): void {
  site
    .command("source")
    .description("Manage the site source snapshot Cloud builds from")
    .command("push")
    .description("Pack the project's site source and upload it to Supatype Cloud")
    .option("--env <name>", "Environment (default: the link's default)")
    .option("--dir <path>", "Directory to pack (default: the project root)")
    .action(async (opts: SourcePushOptions) => void (await pushSiteSourceCommand(process.cwd(), opts)))
}
