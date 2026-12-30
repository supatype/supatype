import { useCallback, useState } from "react"
import type { SupatypeClient } from "@supatype/client"
import { isJsonObject, isUnknown } from "../lib/json.js"
import { membershipRequest } from "../lib/membership-request.js"
import { useAdminClient } from "./useAdminClient.js"

/** What one link covers. */
export type PreviewScope = "record" | "project"

/** A freshly minted link. The code is in it exactly once. */
export interface MintedPreviewLink {
  /** The credential. Shown once and never stored: this is the only time Studio holds it. */
  code: string
  /** The link's public identity, which is what a later revoke names. */
  id: string
  /** ISO timestamp. */
  expiresAt: string
  scope: PreviewScope
}

/** An outstanding link, as listed. It carries no credential. */
export interface PreviewLinkSummary {
  id: string
  scope: PreviewScope
  createdAt: string
  expiresAt: string
}

/**
 * The record a link covers: named by its id for a one-field key, by an object of every key field
 * (each as text) for a composite one. Exactly one of the two goes to the server, which refuses both.
 */
export type PreviewRecord = { recordId: string } | { recordKey: Record<string, string> }

/** The record as the mint request carries it. */
export function previewRecordBody(record: PreviewRecord): Record<string, unknown> {
  return "recordKey" in record ? { recordKey: record.recordKey } : { recordId: record.recordId }
}

/** The record as the list request's query carries it: `recordKey` as URL-encoded JSON. */
export function previewRecordQuery(record: PreviewRecord): string {
  return "recordKey" in record
    ? `recordKey=${encodeURIComponent(JSON.stringify(record.recordKey))}`
    : `recordId=${encodeURIComponent(record.recordId)}`
}

export interface MintPreviewLinkOptions {
  scope: PreviewScope
  model?: string
  record?: PreviewRecord
  ttl?: number
}

export interface UsePreviewLinksReturn {
  minting: boolean
  /** Why the last call failed, kept verbatim: the server explains the refusal. */
  error: string | null
  mint: (options: MintPreviewLinkOptions) => Promise<MintedPreviewLink | null>
  list: (model: string, record: PreviewRecord) => Promise<PreviewLinkSummary[]>
  revoke: (id: string) => Promise<boolean>
  revokeAll: () => Promise<boolean>
}

/** Makes a link. Throws with the server's reason when it is refused. */
export async function requestPreviewLink(
  client: SupatypeClient,
  options: MintPreviewLinkOptions,
): Promise<MintedPreviewLink> {
  const body = await membershipRequest(client, "/preview-links", isJsonObject, {
    method: "POST",
    body: {
      scope: options.scope,
      ...(options.model !== undefined && { model: options.model }),
      ...(options.record !== undefined && previewRecordBody(options.record)),
      ...(options.ttl !== undefined && { ttl: options.ttl }),
    },
  })
  return {
    code: String(body["code"] ?? ""),
    id: String(body["id"] ?? ""),
    expiresAt: String(body["expiresAt"] ?? ""),
    scope: options.scope,
  }
}

/** Withdraws one link. `keepalive` lets the request outlive a page that is being left. */
export async function revokePreviewLink(client: SupatypeClient, id: string, { keepalive = false } = {}): Promise<void> {
  await membershipRequest(client, `/preview-links/${encodeURIComponent(id)}/revoke`, isUnknown, {
    method: "POST",
    ...(keepalive && { keepalive }),
  })
}

/**
 * Mint, list and withdraw the links that let someone without an account read a draft.
 *
 * Not data-plane traffic, so it goes beside `/studio/proxy` rather than through it, the same
 * journey Studio membership takes. The server is the authority on every refusal: whether this
 * project allows project-wide links, whether the caller's role may mint one, and whether the
 * requested lifetime is past the ceiling. A client-side copy of those rules would drift, and the
 * one thing worse than refusing a link is refusing it for the wrong reason.
 *
 * **A link can be revoked on its own.** It used to be all or nothing: the link was a signed token,
 * which cannot be recalled, so withdrawing one meant bumping a counter that stranded every other
 * link in the project. Sending a link to the wrong person therefore broke everyone else's. A link
 * is now an id and a secret with only the id kept, so there is something to name and take back, and
 * `revokeAll` survives as the panic button rather than as the only button.
 */
export function usePreviewLinks(): UsePreviewLinksReturn {
  const client = useAdminClient()
  const [minting, setMinting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const mint = useCallback<UsePreviewLinksReturn["mint"]>(
    async (options) => {
      setMinting(true)
      setError(null)
      try {
        return await requestPreviewLink(client, options)
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not mint a preview link")
        return null
      } finally {
        setMinting(false)
      }
    },
    [client],
  )

  const list = useCallback<UsePreviewLinksReturn["list"]>(
    async (model, record) => {
      try {
        const query = `?model=${encodeURIComponent(model)}&${previewRecordQuery(record)}`
        const body = await membershipRequest(client, `/preview-links${query}`, isJsonObject)
        const links = body["links"]
        const rows = Array.isArray(links) ? links.filter(isJsonObject) : []
        return rows.map((row): PreviewLinkSummary => ({
          id: String(row["id"] ?? ""),
          scope: row["scope"] === "project" ? "project" : "record",
          createdAt: String(row["createdAt"] ?? ""),
          expiresAt: String(row["expiresAt"] ?? ""),
        }))
      } catch {
        // Not surfaced as the panel's error: failing to list is not failing to share, and putting
        // it in the same place would make a read problem look like the mint being refused.
        return []
      }
    },
    [client],
  )

  const revoke = useCallback<UsePreviewLinksReturn["revoke"]>(
    async (id) => {
      setError(null)
      try {
        await revokePreviewLink(client, id)
        return true
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not revoke that preview link")
        return false
      }
    },
    [client],
  )

  const revokeAll = useCallback(async (): Promise<boolean> => {
    setError(null)
    try {
      await membershipRequest(client, "/preview-links/revoke", isUnknown, { method: "POST", body: {} })
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not revoke preview links")
      return false
    }
  }, [client])

  return { minting, error, mint, list, revoke, revokeAll }
}
