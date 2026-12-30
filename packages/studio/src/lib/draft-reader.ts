/**
 * Studio reading drafts for the preview's page. The preview link and the token it buys stay here: the
 * page is given the rows of a read that passes these checks, and nothing else.
 */
import { PreviewCredential, type DraftAnswer, type DraftRead } from "@supatype/client/bindings"
import { draftHeaders, draftQuery } from "./draft-read.js"

/** Where drafts are read from, with what, and which tables the page may name. */
export interface DraftSource {
  apiUrl: string
  anonKey: string
  /** The preview link's code. */
  code: string
  tables: readonly string[]
}

export type ReadDrafts = (source: DraftSource, read: DraftRead) => Promise<DraftAnswer | null>

const WINDOW_MS = 10_000
const READS_PER_WINDOW = 120
const MAX_ANSWER_BYTES = 2 * 1024 * 1024
const READ_TIMEOUT_MS = 10_000
/** A link that would not exchange is left alone this long. */
const RETRY_MS = 30_000
const ANSWER_HEADERS = ["content-type", "content-range", "range-unit", "preference-applied"]

/** Whether one more read may be made now. */
function rateLimit(): () => boolean {
  let made: number[] = []
  return () => {
    const now = Date.now()
    made = made.filter((at) => now - at < WINDOW_MS)
    if (made.length >= READS_PER_WINDOW) return false
    made.push(now)
    return true
  }
}

function exchangeWith(anonKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers)
    headers.set("apikey", anonKey)
    return fetch(input, { ...init, headers, credentials: "omit", redirect: "error" })
  }
}

/** The tokens one link buys, or null while it will not give one. */
function tokens(): (source: DraftSource) => Promise<string | null> {
  let held: { of: string; credential: PreviewCredential; failedUntil: number } | null = null
  return async ({ apiUrl, anonKey, code }) => {
    const of = JSON.stringify([apiUrl, code])
    if (held?.of !== of) held = { of, credential: new PreviewCredential(apiUrl, code, exchangeWith(anonKey)), failedUntil: 0 }
    const current = held
    if (Date.now() < current.failedUntil) return null
    try {
      return await current.credential.token()
    } catch {
      current.failedUntil = Date.now() + RETRY_MS
      return null
    }
  }
}

/** The answer's text, or null once it is past the size the page is given. */
async function cappedText(response: Response): Promise<string | null> {
  if (response.body === null) return ""
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ""
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.byteLength
    if (size > MAX_ANSWER_BYTES) {
      await reader.cancel()
      return null
    }
    text += decoder.decode(value, { stream: true })
  }
}

async function answerOf(response: Response): Promise<DraftAnswer | null> {
  if (!response.ok) return null
  const body = await cappedText(response)
  if (body === null) return null
  const headers = ANSWER_HEADERS.flatMap((name) => {
    const value = response.headers.get(name)
    return value === null ? [] : [[name, value] as const]
  })
  return { status: response.status, headers: Object.fromEntries(headers), body }
}

/** The address of a read the page may have, or null. */
function addressOf({ apiUrl, tables }: DraftSource, { table, query }: DraftRead): string | null {
  const asked = draftQuery(query)
  if (asked === null || !tables.includes(table)) return null
  return `${apiUrl.replace(/\/$/, "")}/rest/v1/${encodeURIComponent(table)}${asked === "" ? "" : `?${asked}`}`
}

export function draftReader(): ReadDrafts {
  const allowed = rateLimit()
  const tokenFor = tokens()
  return async (source, read) => {
    const address = addressOf(source, read)
    const asked = draftHeaders(read.headers)
    if (address === null || asked === null || !allowed()) return null
    const token = await tokenFor(source)
    if (token === null) return null
    try {
      const response = await fetch(address, {
        method: read.method,
        headers: { ...asked, apikey: source.anonKey, Authorization: `Bearer ${token}`, "Accept-Profile": "draft" },
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      })
      return await answerOf(response)
    } catch {
      return null
    }
  }
}
