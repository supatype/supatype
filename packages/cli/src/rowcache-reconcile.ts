/**
 * Ask the running server to sign tables up for the row cache, and say what came of it.
 *
 * `cache: { rows: true }` is a declaration; registration with pg_keyspace is what makes it do
 * anything, and only the server can do it (it re-reads the manifest the push just wrote, so the
 * declared set is never accepted from the wire). Deliberately not a PATCH to
 * `/admin/v1/config/rest`: a schema push must not write operator choices.
 *
 * Never an error. A push against a stopped stack is ordinary, and a server older than the endpoint
 * reconciles on its own when it picks up the new manifest.
 */
import { isArrayOf, isBoolean, isShape, isString, optional, readJson, type FromShape } from "@supatype/shared"
import { adminHeaders } from "./rest-cache-admin.js"
import { resolveProjectApiUrl } from "./resolve-api-url.js"
import { declaresRowCache, manifestCache } from "./model-cache.js"

const REQUEST_TIMEOUT_MS = 10_000

const LATER = "it signs tables up when the server picks up the new schema"

const isSkipped = isShape({ table: isString, reason: isString })

/** The server's answer. Every field is absent when it has nothing to say. */
const OUTCOME = {
  registered: optional(isArrayOf(isString)),
  unregistered: optional(isArrayOf(isString)),
  skipped: optional(isArrayOf(isSkipped)),
  unavailable: optional(isBoolean),
  error: optional(isString),
}
const isReconcileOutcome = isShape(OUTCOME)
type ReconcileOutcome = FromShape<typeof OUTCOME>

/** What a push says about the row cache, as lines to print. Empty when nothing changed. */
export async function rowCacheReconcileNotes(cwd: string, ast: unknown): Promise<string[]> {
  try {
    const url = `${resolveProjectApiUrl(cwd)}/admin/v1/cache/rowcache/reconcile`
    const res = await fetch(url, {
      method: "POST",
      headers: adminHeaders(cwd),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    // An older server has no such route: it reconciles on its own once the manifest goes live.
    if (res.status === 404) return failureNote(ast, `this server has no reconcile endpoint, ${LATER}.`)
    if (!res.ok) return failureNote(ast, `the server answered HTTP ${res.status}${await errorDetail(res)}, ${LATER}.`)
    return outcomeNotes(await readJson(res, isReconcileOutcome), ast)
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    return failureNote(ast, `could not reach the server (${reason}), ${LATER}.`)
  }
}

/**
 * A failed call is only worth a line to someone who declared the row cache. A schema with no
 * `rows: true` table has nothing to sign up, and a push against a stopped stack is ordinary.
 */
function failureNote(ast: unknown, message: string): string[] {
  return declaresRowCache(ast) ? [`Row cache: ${message}`] : []
}

/** The server's own `error` field from a failed answer, when it sent one. */
async function errorDetail(res: Response): Promise<string> {
  try {
    const body = await readJson(res, isReconcileOutcome)
    return body.error === undefined ? "" : ` (${body.error})`
  } catch {
    return ""
  }
}

function outcomeNotes(outcome: ReconcileOutcome, ast: unknown): string[] {
  const notes: string[] = []
  if (outcome.error !== undefined) notes.push(`Row cache: the server could not reconcile: ${outcome.error}`)
  if (outcome.unavailable === true) {
    // Only worth saying to someone who asked for the row cache.
    if (declaresRowCache(ast)) notes.push(unavailableNote(ast))
    return notes
  }
  const { registered = [], unregistered = [], skipped = [] } = outcome
  if (registered.length > 0) notes.push(`Row cache: registered ${registered.join(", ")}`)
  if (unregistered.length > 0) notes.push(`Row cache: unregistered ${unregistered.join(", ")}`)
  for (const s of skipped) notes.push(`Row cache: skipped ${s.table} (${s.reason})`)
  return notes
}


function unavailableNote(ast: unknown): string {
  const tables = Object.entries(manifestCache(ast))
    .filter(([, entry]) => entry.rows === true)
    .map(([table]) => table)
    .sort()
  return `Row cache: this database has no row cache (pg_keyspace is not installed), so ${tables.join(", ")} declare rows: true but are not served from it.`
}
