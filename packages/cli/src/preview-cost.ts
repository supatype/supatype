import { confirm } from "./ui/confirm.js"
import { isInteractive } from "./ui/interactive.js"
import { error, plain } from "./ui/messages.js"

/**
 * What a preview environment costs, as Supatype Cloud says it everywhere: the MCP tool, Studio's confirm,
 * the pricing page and the docs. It is the control plane's one notice (previewCostNotice in supatype-cloud's
 * plan-copy.ts), in its bare-number form because the CLI does not know the organisation's currency;
 * tests/fixtures/preview-cost-notice.txt holds the control plane's copy and a test holds this to it.
 */
export const PREVIEW_COST_NOTICE =
  "A preview environment costs 0.01344 an hour for every hour it exists, awake or asleep, up to 2.27 for its full 7 days. Preview hours are outside the spend cap, and the plan's compute credit does not cover them. Its database, file storage and egress count toward your plan's allowance like any other usage. It is deleted 7 days after it is created."

/** `unattended`: no terminal to ask in and no `--yes`, so nothing was agreed. */
export type PreviewCostAnswer = "agreed" | "declined" | "unattended"

/**
 * Print the cost notice and get the person's agreement to create a preview. `yes` (`--yes`) skips the
 * question, never the notice. With no terminal to ask in and no `--yes`, the answer is no and the
 * command says how to agree, so a script never starts billing by accident.
 */
export async function previewCostAnswer(yes: boolean): Promise<PreviewCostAnswer> {
  plain(PREVIEW_COST_NOTICE)
  if (yes) return "agreed"
  if (!isInteractive()) {
    error("Creating a preview is billed by the hour. Pass --yes to create it without being asked.")
    return "unattended"
  }
  return (await confirm("Create the preview environment?", { default: false })) ? "agreed" : "declined"
}
