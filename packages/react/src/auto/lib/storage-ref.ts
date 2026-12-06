import type { StorageClient } from "@supatype/client"
import { isJsonObject } from "@supatype/common/record-checks"

/** What the inputs need of the client to read and write files: the storage side only. */
export interface StorageHolder {
  storage: StorageClient
}

/** A file kept in storage: which bucket, which object, and what it was when it was uploaded. */
export interface StorageRef {
  bucket: string
  path: string
  mimeType?: string
  size?: number
}

/** A stored reference read from a JSONB value, a JSON string, or a bare path; null when it names no file. */
export function parseStorageRef(value: unknown, fallbackBucket: string): StorageRef | null {
  if (value === null || value === undefined) return null
  if (isJsonObject(value)) return refFromObject(value, fallbackBucket)
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (trimmed === "") return null
  if (trimmed.startsWith("{")) return refFromJsonText(trimmed, fallbackBucket)
  return { bucket: fallbackBucket, path: trimmed.replace(/^\/(?:assets\/)?/, "") }
}

function refFromObject(row: Record<string, unknown>, fallbackBucket: string): StorageRef | null {
  const bucket = String(row["bucket"] ?? fallbackBucket)
  const path = String(row["path"] ?? "")
  if (bucket === "" || path === "") return null
  return {
    bucket,
    path,
    ...(row["mimeType"] !== undefined && { mimeType: String(row["mimeType"]) }),
    ...(row["size"] !== undefined && { size: Number(row["size"]) }),
  }
}

function refFromJsonText(text: string, fallbackBucket: string): StorageRef | null {
  try {
    return parseStorageRef(JSON.parse(text), fallbackBucket)
  } catch {
    return null
  }
}

/** The object key for `name` inside folder `prefix`: the list API returns names relative to the folder. */
export function resolveStorageObjectPath(prefix: string, name: string): string {
  const folder = prefix.replace(/\/+$/, "")
  if (folder === "") return name
  return name.startsWith(`${folder}/`) ? name : `${folder}/${name}`
}
