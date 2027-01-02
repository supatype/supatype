import type { Command } from "commander"

/**
 * The environment the line names for a subcommand whose parent also declares `--env`. Commander
 * hands the flag to the parent wherever it was typed, so the subcommand's own options do not hold it.
 */
export function namedEnvironment(command: Command): string | undefined {
  const { env } = command.optsWithGlobals<{ env?: string }>()
  if (env !== undefined) return env
  // `--environment` has a default on its command, so it counts only when it was typed.
  const parent = command.parent
  if (parent?.getOptionValueSource("environment") !== "cli") return undefined
  return parent.opts<{ environment?: string }>().environment
}
