/**
 * A model's `webhooks` declaration: outbound webhooks that fire on its committed creates, updates
 * and deletes.
 *
 * The server reads the declaration from the manifest key `webhooks`, keyed by table as Postgres
 * keeps the name, then by project-unique webhook name. A declaration the reader cannot honour fails
 * the push by name rather than silently never firing.
 */
import { keptName, type ManifestSecretName, type ManifestWebhookEntry, type WebhookMap } from "@supatype/shared"
import { envReferenceName } from "@supatype/types"
import { astModels, objectAt } from "./ast-read.js"
import type { ModelWebhooksAst } from "./schema-ast-v2.js"

export const WEBHOOK_EVENTS = ["create", "update", "delete"] as const
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]

function isWebhookEvent(value: string): value is WebhookEvent {
  return (WEBHOOK_EVENTS as readonly string[]).includes(value)
}

const WEBHOOK_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
const WEBHOOK_KEYS = ["on", "url", "secret"] as const

/** What the extractor read of one webhook entry, before it is checked. */
export interface ParsedModelWebhook {
  on?: string[]
  url?: string
  secret?: string
  unreadable?: string[]
  unknown?: string[]
}

/** What the extractor read of a model's whole `webhooks` block. */
export interface ParsedModelWebhooks {
  entries?: Record<string, ParsedModelWebhook>
  unreadable?: string[]
}

function envReferenceNameStrict(value: string): string | undefined {
  const name = envReferenceName(value)
  if (name === undefined) return undefined
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : undefined
}

function refuseUnreadable(model: string, parsed: ParsedModelWebhooks): void {
  const whole = parsed.unreadable?.[0]
  if (whole !== undefined) {
    throw new Error(
      `Model "${model}": \`webhooks\` could not be read; it must be an object of webhook name to { on, url, secret }.`,
    )
  }
  for (const [name, entry] of Object.entries(parsed.entries ?? {})) {
    const unknown = entry.unknown?.[0]
    if (unknown !== undefined) {
      throw new Error(`Model "${model}": \`webhooks.${name}.${unknown}\` is not a setting of a webhook. The settings are ${WEBHOOK_KEYS.join(", ")}.`)
    }
    const unreadable = entry.unreadable?.[0]
    if (unreadable !== undefined) {
      const wanted =
        unreadable === "on"
          ? 'a tuple of events such as ["create", "update"]'
          : unreadable === "url"
            ? 'an https URL or an env("NAME") reference'
            : 'an env("NAME") reference'
      throw new Error(`Model "${model}": \`webhooks.${name}.${unreadable}\` could not be read; it must be ${wanted}.`)
    }
  }
}

function assertEntry(model: string, name: string, entry: ParsedModelWebhook): ModelWebhooksAst[string] {
  if (!WEBHOOK_NAME.test(name)) {
    throw new Error(`Model "${model}": \`webhooks.${name}\` is not a webhook name: letters, digits, "-" and "_", starting with a letter, at most 64 characters.`)
  }
  const events = entry.on
  if (events === undefined || events.length === 0) {
    throw new Error(`Model "${model}": \`webhooks.${name}.on\` must name at least one of ${WEBHOOK_EVENTS.join(", ")}.`)
  }
  const seen = new Set<string>()
  const on: WebhookEvent[] = []
  for (const event of events) {
    if (!isWebhookEvent(event)) {
      throw new Error(`Model "${model}": \`webhooks.${name}.on\` names "${event}", which is not one of ${WEBHOOK_EVENTS.join(", ")}.`)
    }
    if (seen.has(event)) {
      throw new Error(`Model "${model}": \`webhooks.${name}.on\` names "${event}" more than once.`)
    }
    seen.add(event)
    on.push(event)
  }
  const url = entry.url
  if (url === undefined || url.trim() === "") {
    throw new Error(`Model "${model}": \`webhooks.${name}.url\` must be an https URL or an env("NAME") reference.`)
  }
  if (envReferenceName(url) === undefined) {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      throw new Error(`Model "${model}": \`webhooks.${name}.url\` must be an absolute https URL or an env("NAME") reference.`)
    }
    if (parsed.protocol !== "https:") {
      throw new Error(`Model "${model}": \`webhooks.${name}.url\` must be an https URL or an env("NAME") reference.`)
    }
  }
  const secret = entry.secret
  if (secret === undefined || envReferenceNameStrict(secret) === undefined) {
    throw new Error(
      `Model "${model}": \`webhooks.${name}.secret\` must name an environment variable as env("NAME"), not hold the secret.`,
    )
  }
  return { on, url, secret }
}

/**
 * Check a parsed `webhooks` block and return what the AST carries. Absent when the model wrote
 * none; an empty block is refused because it would declare no webhook.
 */
export function assertWebhooksAreServable(
  parsed: ParsedModelWebhooks | undefined,
  model: string,
): ModelWebhooksAst | undefined {
  if (parsed === undefined) return undefined
  refuseUnreadable(model, parsed)
  const entries = parsed.entries ?? {}
  const names = Object.keys(entries)
  if (names.length === 0) {
    throw new Error(`Model "${model}": \`webhooks\` names no webhook. Add one, or remove the block.`)
  }
  const out: ModelWebhooksAst = {}
  for (const name of names.sort()) {
    out[name] = assertEntry(model, name, entries[name]!)
  }
  return out
}

/** Refuse the same webhook name on two models: the admin API addresses deliveries by name. */
export function assertWebhookNamesAreUnique(ast: { models: Array<{ name: string; annotations?: { platform?: { webhooks?: ModelWebhooksAst } } }> }): void {
  const owner = new Map<string, string>()
  for (const model of ast.models) {
    for (const name of Object.keys(model.annotations?.platform?.webhooks ?? {})) {
      const previous = owner.get(name)
      if (previous !== undefined) {
        throw new Error(`Webhooks must have unique names across models: "${name}" is declared on both "${previous}" and "${model.name}".`)
      }
      owner.set(name, model.name)
    }
  }
}

function manifestURL(url: string): string | ManifestSecretName {
  const env = envReferenceName(url)
  return env === undefined ? url : { env }
}

/** The manifest's `webhooks` map for the extracted AST, keyed by table then webhook name. */
export function manifestWebhooks(ast: unknown): WebhookMap {
  const out: WebhookMap = {}
  for (const model of astModels(ast)) {
    const table = objectAt(model, "annotations", "db")?.["tableName"]
    const declared = objectAt(model, "annotations", "platform", "webhooks")
    const modelName = model["name"]
    if (typeof table !== "string" || table.length === 0 || typeof modelName !== "string" || declared === undefined) continue
    const entries: Record<string, ManifestWebhookEntry> = {}
    for (const [name, raw] of Object.entries(declared)) {
      const value = objectAt(raw)
      if (value === undefined) continue
      const on = Array.isArray(value["on"]) ? value["on"].filter((e): e is WebhookEvent => typeof e === "string" && isWebhookEvent(e)) : []
      const url = value["url"]
      const secret = value["secret"]
      if (on.length === 0 || typeof url !== "string" || typeof secret !== "string") continue
      entries[name] = { model: modelName, events: on, url: manifestURL(url), secret: { env: envReferenceName(secret) ?? secret } }
    }
    if (Object.keys(entries).length > 0) out[keptName(table)] = entries
  }
  return out
}

/** Every environment variable named by a schema webhook URL or secret, de-duplicated and sorted. */
export function webhookSecretNames(ast: unknown): string[] {
  const names = new Set<string>()
  for (const entries of Object.values(manifestWebhooks(ast))) {
    for (const entry of Object.values(entries)) {
      if (typeof entry.url !== "string") names.add(entry.url.env)
      names.add(entry.secret.env)
    }
  }
  return [...names].sort()
}
