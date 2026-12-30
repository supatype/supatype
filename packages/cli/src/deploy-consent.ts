/**
 * What `supatype deploy` asks before it applies a schema change that loses data, fills existing rows,
 * widens access or locks a large table: the question `supatype push` asks. A deploy sent `force`
 * without looking, so all of these applied unasked.
 */
import { consentDepsFromDiff, settleRenames } from "./destructive-consent.js"
import { consentChanges, isRisky, plannedChanges } from "./diff-output.js"
import type { DiffResult } from "./engine-client.js"
import { confirm } from "./ui/confirm.js"
import { isInteractive } from "./ui/interactive.js"
import { plain, warn } from "./ui/messages.js"

/** A deploy stopped before its schema was applied: declined, or nobody there to ask. */
export class DeployNotConfirmed extends Error {
  override readonly name = "DeployNotConfirmed"
}

/**
 * Lists the plan's risky changes and asks about them in a terminal. Throws {@link DeployNotConfirmed}
 * on a no, or where there is no terminal, so nothing after the schema runs either. `command` is the
 * deploy as typed, for the message that names `--yes`.
 */
export async function confirmDeployChanges(cwd: string, diff: DiffResult, command: string): Promise<void> {
  const risky = [...plannedChanges(diff), ...consentChanges(diff)].filter(isRisky)
  if (risky.length === 0) return
  warn(`This deploy makes ${risky.length} schema change(s) that need your say:`)
  for (const change of risky) plain(`  [!] ${change.label}`)
  // A deploy records no rename itself: it names the command that does, in a terminal or not.
  const renames = await settleRenames(consentDepsFromDiff(cwd, async () => diff), false, async () => false)
  for (const line of renames.hint) plain(line)
  if (isInteractive() && (await confirm("Deploy these changes?", { default: false }))) return
  throw new DeployNotConfirmed(`Nothing was deployed. To apply these changes on purpose, run \`${command} --yes\`.`)
}
