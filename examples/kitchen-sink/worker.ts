/**
 * The desk: reads every ticket the app claims, from the `ticket-claimed` topic.
 *
 *   pnpm dev       # in one terminal
 *   pnpm worker    # in another, then claim a ticket in the app
 *
 * The `desk` group keeps its own position in the log and moves forward only when a batch is
 * committed, so delivery is at least once: a batch this process dies in the middle of is read
 * again after a restart, and the handler must be safe to run twice on the same event. The rule
 * for the group is `Private`, so the caller is the service role.
 */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { createClient } from "./supatype/generated/client"

const KONG_PORT = process.env["SUPATYPE_KONG_PORT"] ?? "18473"
const URL = process.env["SUPATYPE_URL"] ?? `http://127.0.0.1:${KONG_PORT}`

/** A key from the environment, else the line `supatype keys --write` put in `.env`. */
function envKey(names: string[], line: string): string {
  for (const name of names) {
    const value = process.env[name]
    if (value) return value
  }
  const env = readFileSync(resolve(import.meta.dirname, ".env"), "utf8")
  const match = env.match(new RegExp(`^${line}=(.*)$`, "m"))
  if (!match) throw new Error(`no ${line} in .env: run \`supatype dev\` first`)
  return match[1]!.trim().replace(/^"|"$/g, "")
}

const client = createClient({
  url: URL,
  anonKey: envKey(["SUPATYPE_ANON_KEY", "ANON_KEY"], "ANON_KEY"),
  serviceRoleKey: envKey(["SUPATYPE_SERVICE_ROLE_KEY", "SERVICE_ROLE_KEY"], "SERVICE_ROLE_KEY"),
})

/** What the app publishes, checked rather than assumed: an event is `unknown` until it is. */
function isClaim(event: unknown): event is { attendeeId: string; reference: string } {
  return (
    typeof event === "object" &&
    event !== null &&
    "attendeeId" in event &&
    typeof event.attendeeId === "string" &&
    "reference" in event &&
    typeof event.reference === "string"
  )
}

for await (const batch of client.topics.ticketClaimed.consume({ group: "desk" })) {
  for (const event of batch.events) {
    if (!isClaim(event)) continue
    console.log(`ticket ${event.reference} claimed by ${event.attendeeId}`)
  }
  await batch.commit()
}
