/**
 * A push check on `mcp.app.consentUrl`: a typo there leaves every end user who connects an agent on a
 * 404. The answer is a warning, never a failure: the page may be deployed after the push, and a
 * network error says nothing about the page.
 */
import { warn } from "./ui/messages.js"
import type { SupatypeProjectConfig } from "./project-config.js"

const PROBE_TIMEOUT_MS = 5_000

/** A server that does not do HEAD says so with one of these; GET then tells the truth. */
const HEAD_REFUSED = new Set([405, 501])

async function statusOf(fetchImpl: typeof fetch, url: string, method: "HEAD" | "GET", timeoutMs: number): Promise<number | undefined> {
  try {
    const response = await fetchImpl(url, { method, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) })
    return response.status
  } catch {
    return undefined
  }
}

/** The warning for a consent page that answers 404, or undefined when it answers or cannot be reached. */
export async function consentPageWarning(
  url: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs: number = PROBE_TIMEOUT_MS,
): Promise<string | undefined> {
  let status = await statusOf(fetchImpl, url, "HEAD", timeoutMs)
  if (status !== undefined && HEAD_REFUSED.has(status)) status = await statusOf(fetchImpl, url, "GET", timeoutMs)
  if (status !== 404) return undefined
  return (
    `mcp.app.consentUrl ${url} answers 404, so a user connecting an agent would land on a missing page. ` +
    "Deploy the page or correct mcp.app.consentUrl."
  )
}

/** Warns when the app MCP is on and its own approval page answers 404. */
export async function warnOnMissingConsentPage(config: SupatypeProjectConfig): Promise<void> {
  const app = config.mcp?.app
  if (app?.enabled !== true || app.consentUrl === undefined) return
  const warning = await consentPageWarning(app.consentUrl)
  if (warning !== undefined) warn(warning)
}
