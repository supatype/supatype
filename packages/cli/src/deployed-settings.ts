/**
 * `supatype pull --deployed` for the per-environment settings: read the effective app MCP,
 * publishing, realtime, rich text and hosted site settings Cloud holds, and write them into `supatype.config.ts` through
 * the settings-aware writer. A local setting that differs is reported so the whole pull can stop
 * under decision N2 unless `--force`.
 */
import { existsSync, readFileSync } from "node:fs"
import { configSettingsConflicts, renderConfigSettings } from "./app-config.js"
import { askOrNull, type AskProject } from "./deployed-ask.js"
import { parseDeployedSettings, settingsConfigEdits } from "./environment-settings.js"
import type { PulledFile } from "./pull-deployed.js"

/** The config update the deployed settings call for, or undefined when there is no change. */
export async function settingsFileToPull(ask: AskProject, configPath: string): Promise<PulledFile | undefined> {
  const answer = await askOrNull(ask, "/settings/deployed")
  if (answer === null) return undefined
  const settings = parseDeployedSettings(answer, "Unexpected answer from /settings/deployed")
  const edits = settingsConfigEdits(settings)
  if (edits.length === 0) return undefined
  if (!existsSync(configPath)) throw new Error("supatype.config.ts not found. Run: supatype init")
  const original = readFileSync(configPath, "utf8")
  const content = renderConfigSettings(original, edits)
  if (content === original) return undefined
  const conflicting = configSettingsConflicts(original, edits)
  return {
    absolute: configPath,
    content,
    source: "settings",
    ...(conflicting.length > 0 && { conflicting }),
  }
}
