import { BucketClient, StorageClient, SupatypeError, createClient, type StorageListEntry, type SupatypeClient } from "@supatype/client"
import { DEMO_BUCKET, DEMO_PICTURES, demoPictureUrl, type DemoPicture } from "./pictures.js"

/**
 * The demo's stand-in for the admin client. It has storage and nothing else: one bucket holding the
 * bundled pictures, which can be listed, downloaded and shown. An upload only calls `refuse`, and
 * everything else rejects without sending a request.
 */

const BASE = "/demo/storage/v1"

const noServer = (): Promise<never> => Promise.reject(new Error("The demo has no storage server."))
const noHeaders = async (): Promise<Record<string, string>> => ({})

/** A bundled picture as a storage server lists it. */
function entryOf(picture: DemoPicture): StorageListEntry {
  const stamp = "2026-12-01T09:00:00Z"
  return { id: picture.name, bucket_id: DEMO_BUCKET, name: picture.name, owner: null, metadata: {}, created_at: stamp, updated_at: stamp, last_accessed_at: stamp, size: null, mimetype: "image/svg+xml" }
}

/** What every bucket of one demo client shares: who hears an upload, and the pictures already downloaded. */
interface DemoHost {
  refuse: () => void
  downloaded: Map<string, Blob>
}

class DemoBucket extends BucketClient {
  constructor(bucket: string, private readonly host: DemoHost) {
    super(BASE, bucket, noHeaders, noServer)
  }

  override list(prefix?: string, options?: { search?: string | undefined }): ReturnType<BucketClient["list"]> {
    const search = options?.search?.toLowerCase() ?? ""
    const found = prefix === undefined ? DEMO_PICTURES.filter((p) => p.name.includes(search)) : []
    return Promise.resolve({ data: found.map(entryOf), count: found.length, error: null })
  }

  override async download(path: string): ReturnType<BucketClient["download"]> {
    const kept = this.host.downloaded.get(path)
    if (kept !== undefined) return { data: kept, error: null }
    const url = demoPictureUrl(path)
    const res = url === null ? null : await fetch(url).catch(() => null)
    if (res === null || !res.ok) return { data: null, error: new SupatypeError({ message: `The demo has no picture at ${path}.` }) }
    const blob = await res.blob()
    this.host.downloaded.set(path, blob)
    return { data: blob, error: null }
  }

  override getPublicUrl(path: string): ReturnType<BucketClient["getPublicUrl"]> {
    return { data: { publicUrl: demoPictureUrl(path) ?? "" } }
  }

  override upload(): ReturnType<BucketClient["upload"]> {
    this.host.refuse()
    return Promise.resolve({ data: null, error: new SupatypeError({ message: "The demo does not upload." }) })
  }
}

class DemoStorage extends StorageClient {
  constructor(private readonly host: DemoHost) {
    super(BASE, noHeaders, noServer)
  }

  override from(bucket: string): BucketClient {
    return new DemoBucket(bucket, this.host)
  }
}

/** Builds the stand-in. `refuse` hears every attempt to upload. */
export function demoClient(refuse: () => void): SupatypeClient {
  const url = window.location.origin
  const real = createClient({ url, anonKey: "demo", auth: { persistSession: false, detectSessionInUrl: false } })
  const storage = new DemoStorage({ refuse, downloaded: new Map() })
  // A proxy, so a part of the client the demo does not stand in for fails by name where it is read.
  return new Proxy(real, {
    get(_target, part) {
      if (part === "storage") return storage
      if (part === "url") return url
      throw new Error(`The demo has no ${String(part)}.`)
    },
  })
}
