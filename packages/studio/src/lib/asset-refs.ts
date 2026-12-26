import { isJsonObject } from "./json.js"

/** An object in storage a record points at: where it is, and the address the record saved for it when it saved one. */
export interface AssetRef {
  bucket: string
  path: string
  /** The saved address of the object, as a rich text image keeps it; undefined for an image field, which keeps only the reference. */
  src?: string
}

/** The deepest a record is searched, and the most references taken from one, so a hostile or huge value cannot hold the tab. */
const MAX_DEPTH = 24
const MAX_REFS = 200

/** `value` as a reference when it names a bucket and a path. */
function refOf(value: Record<string, unknown>): AssetRef | null {
  const { bucket, path, src } = value
  if (typeof bucket !== "string" || bucket === "" || typeof path !== "string" || path === "") return null
  return { bucket, path, ...(typeof src === "string" && src !== "" && { src }) }
}

function collect(value: unknown, depth: number, found: Map<string, AssetRef>): void {
  if (depth > MAX_DEPTH || found.size >= MAX_REFS) return
  if (Array.isArray(value)) {
    for (const item of value) collect(item, depth + 1, found)
    return
  }
  if (!isJsonObject(value)) return
  const ref = refOf(value)
  if (ref !== null) found.set(`${ref.bucket}\n${ref.path}\n${ref.src ?? ""}`, ref)
  for (const child of Object.values(value)) collect(child, depth + 1, found)
}

/**
 * Every storage reference in a record's values: an image field's `{ bucket, path }` and each image
 * in a rich text document or a block (a rich text image holds both its reference and its saved
 * `src`). Found by shape, at any depth, so images inside blocks and documents are not missed.
 */
export function collectAssetRefs(values: unknown): AssetRef[] {
  const found = new Map<string, AssetRef>()
  collect(values, 0, found)
  return [...found.values()]
}
