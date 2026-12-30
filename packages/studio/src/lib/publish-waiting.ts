import type { SupatypeClient } from "@supatype/client"
import { explainRefusal } from "./database-refusal.js"
import { isJsonObject } from "./json.js"
import { publish, WHOLE_RECORD } from "./publishing.js"
import { whereSnapshot } from "./record-key.js"
import type { WaitingChange } from "./waiting-changes.js"

/** How many records are published at once. */
export const PUBLISH_AT_ONCE = 4

const NEWER_IS_LIVE = "A newer save of this is already on your site."
/** `publish` refuses a version that is already live for every language asked for, which is what was wanted. */
const ALREADY_LIVE = /is already live for/

export function waitingKey(entry: Pick<WaitingChange, "model" | "recordId">): string {
  return `${entry.model.name}\n${entry.recordId}`
}

/**
 * Whether a version newer than the listed one has been published since the list was read, so that
 * publishing the listed one would put older content back on the site.
 */
async function overtaken(client: SupatypeClient, entry: WaitingChange): Promise<boolean> {
  const query = client.from(entry.model.versions.versionsTable).select("version,published_locales")
  const { data, error } = await whereSnapshot(query, entry.model, entry.recordId).gt("version", entry.version)
  if (error !== null) throw new Error(error.message)
  const locales = entry.locales ?? [WHOLE_RECORD]
  return (data ?? []).some((row: Record<string, unknown>) => {
    const live = row["published_locales"]
    return isJsonObject(live) && locales.some((l) => l in live)
  })
}

/** Publishes the listed version of one record: null when it is live, else why it is not. */
export async function publishWaitingChange(client: SupatypeClient, entry: WaitingChange): Promise<string | null> {
  try {
    if (await overtaken(client, entry)) return NEWER_IS_LIVE
    const { error } = await publish(client, entry.model, entry.recordId, {
      version: entry.version,
      ...(entry.locales !== undefined && { locales: entry.locales }),
    })
    if (error === null || ALREADY_LIVE.test(error)) return null
    return explainRefusal({ message: error }, entry.model.fields, {}).banner
  } catch (err) {
    return err instanceof Error ? err.message : "Publishing failed"
  }
}

/** Publishes each entry, a few at a time, saying how each went. A refusal stops no other. */
export async function publishWaiting(
  client: SupatypeClient,
  entries: readonly WaitingChange[],
  done: (entry: WaitingChange, refused: string | null) => void,
): Promise<void> {
  const queue = [...entries]
  const worker = async (): Promise<void> => {
    for (let entry = queue.shift(); entry !== undefined; entry = queue.shift()) {
      done(entry, await publishWaitingChange(client, entry))
    }
  }
  await Promise.all(Array.from({ length: Math.min(PUBLISH_AT_ONCE, queue.length) }, worker))
}
