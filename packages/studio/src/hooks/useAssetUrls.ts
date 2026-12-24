import { useContext, useEffect, useRef } from "react"
import { assetUrlsMessage, type BridgeMessage } from "@supatype/client/bindings"
import type { SupatypeClient } from "@supatype/client"
import { collectAssetRefs, type AssetRef } from "../lib/asset-refs.js"
import { browserStorageUrl } from "../lib/storage-ref.js"
import { AdminClientContext } from "./useAdminClient.js"

/** How long a signed link lasts, and how much sooner than that Studio gets new ones while the frame is open. */
export const SIGNED_URL_SECONDS = 3600
export const RENEW_MS = 50 * 60 * 1000

/** The address a page knows an object by: the one saved with it, else its public address. */
function keyOf(client: SupatypeClient, ref: AssetRef): string {
  return ref.src ?? client.storage.from(ref.bucket).getPublicUrl(ref.path).data.publicUrl
}

/** Each bucket's name and whether it is public. Rejects when they cannot be listed, so a failure is not remembered. */
async function listVisibility(client: SupatypeClient): Promise<Map<string, boolean>> {
  const { data, error } = await client.storage.listBuckets()
  if (error !== null) throw error
  return new Map((data ?? []).map((b) => [b.name, b.public]))
}

/** The last listing of the buckets, kept so that typing does not ask for it again. */
interface Listing {
  current: Promise<Map<string, boolean>> | null
}

/** The buckets' visibility, listed once; again when renewing, or when `names` has one not seen before. */
async function visibilityOf(client: SupatypeClient, listing: Listing, names: string[], renewing: boolean): Promise<Map<string, boolean>> {
  const known = renewing ? null : await listing.current
  if (known !== null && names.every((name) => known.has(name))) return known
  listing.current = listVisibility(client).catch((error: unknown) => {
    listing.current = null
    throw error
  })
  return listing.current
}

/** A signed link for each of `refs` (all in one bucket), keyed by the address the page knows each by. */
async function signBucket(client: SupatypeClient, bucket: string, refs: AssetRef[]): Promise<Map<string, string>> {
  const { data } = await client.storage.from(bucket).createSignedUrls([...new Set(refs.map((r) => r.path))], SIGNED_URL_SECONDS)
  const signed = new Map<string, string>()
  for (const entry of data ?? []) {
    if (entry.error !== null || entry.signedUrl === "") continue
    for (const ref of refs.filter((r) => r.path === entry.path)) signed.set(keyOf(client, ref), browserStorageUrl(client.url, entry.signedUrl))
  }
  return signed
}

/** The private-bucket references among `refs` that need a link: all of them when renewing, else those not yet signed. */
async function wanted(client: SupatypeClient, refs: AssetRef[], state: { have: Map<string, string>; listing: Listing; renewing: boolean }): Promise<AssetRef[]> {
  if (refs.length === 0) return []
  const { have, listing, renewing } = state
  const isPublic = await visibilityOf(client, listing, refs.map((r) => r.bucket), renewing)
  return refs.filter((r) => isPublic.get(r.bucket) === false && (renewing || !have.has(keyOf(client, r))))
}

/** The links `have` holds for `refs`, by the address the page knows each by. */
function signedFor(client: SupatypeClient, refs: AssetRef[], have: Map<string, string>): Record<string, string> {
  const urls: Record<string, string> = {}
  for (const ref of refs) {
    const key = keyOf(client, ref)
    const url = have.get(key)
    if (url !== undefined) urls[key] = url
  }
  return urls
}

/** Signs what `refs` need and stores the links in `have`. */
async function sign(client: SupatypeClient, refs: AssetRef[], have: Map<string, string>): Promise<void> {
  const buckets = [...new Set(refs.map((r) => r.bucket))]
  const groups = await Promise.all(buckets.map((b) => signBucket(client, b, refs.filter((r) => r.bucket === b))))
  for (const group of groups) for (const [key, url] of group) have.set(key, url)
}

/**
 * Keeps the framed page able to show images from private buckets while it is edited. Signed links
 * for the record's private images are made when they first appear and renewed before the hour is
 * out, and sent to the page as `asset-urls`. They live here and on the page only: never in the form.
 * Returns `resend`, for a page that has just loaded and has none.
 */
export function useAssetUrls(post: (message: BridgeMessage) => void, values: Record<string, unknown>): { resend: () => void } {
  const client = useContext(AdminClientContext)
  const cache = useRef(new Map<string, string>())
  const listing: Listing = useRef<Promise<Map<string, boolean>> | null>(null)
  const latest = useRef({ post, values })
  latest.current = { post, values }

  // One run at a time: a second one started before the first has signed would sign the same again.
  const queue = useRef(Promise.resolve())
  const refresh = (renewing: boolean): void => {
    queue.current = queue.current.then(() => run(renewing)).catch(() => undefined)
  }

  const run = async (renewing: boolean): Promise<void> => {
    if (client === null) return
    const refs = collectAssetRefs(latest.current.values)
    try {
      await sign(client, await wanted(client, refs, { have: cache.current, listing, renewing }), cache.current)
    } catch {
      // A bucket or link that cannot be had leaves that image as saved; the rest still go out.
    }
    const urls = signedFor(client, refs, cache.current)
    if (Object.keys(urls).length > 0) latest.current.post(assetUrlsMessage(urls))
  }

  useEffect(() => { refresh(false) }, [values, client])
  useEffect(() => {
    const timer = setInterval(() => { refresh(true) }, RENEW_MS)
    return () => { clearInterval(timer) }
  }, [client])
  return { resend: () => { refresh(false) } }
}
