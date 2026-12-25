import { useCallback, useRef, useState } from "react"
import { useSupatype } from "../../../context.js"
import { resolveStorageObjectPath, type StorageHolder, type StorageRef } from "../../lib/storage-ref.js"
import { messageOf } from "../../lib/text.js"

/** The first file chosen, uploaded; the rest are ignored, as a file or image field holds one. */
export const firstFileOf = (upload: (file: File) => Promise<void>) => (files: FileList): void => {
  const file = files[0]
  if (file) void upload(file)
}

/** A field's upload in progress, the way to start one, and why the last one failed. */
export interface FieldUpload {
  uploading: boolean
  upload: (file: File) => Promise<void>
  /** The storage server's own words for a refusal, or the network's; null while the last upload worked. */
  problem: string | null
}

/**
 * Uploads `file` into `bucket`, inside `directory` with a timestamp so two files of one name do
 * not collide, and resolves to the stored file. Rejects with the storage server's words when refused.
 */
export async function uploadToBucket(client: StorageHolder, target: { directory: string; bucket: string }, file: File): Promise<StorageRef> {
  const { directory, bucket } = target
  const path = resolveStorageObjectPath(directory, `${Date.now()}-${file.name}`)
  const result = await client.storage.from(bucket).upload(path, file, { contentType: file.type, upsert: true })
  if (result.error) throw new Error(result.error.message)
  return { bucket, path, mimeType: file.type, size: file.size }
}

/**
 * Uploads a file a field was given into `bucket`, inside `directory` (the field's name; empty for the
 * bucket's top) with a timestamp so two files of one name do not collide, and hands `commit` the stored file. It runs as the signed-in
 * person, so a bucket they may not write to refuses here. A refused or failed upload leaves the
 * field as it was and says why in `problem`.
 */
export function useFieldUpload(target: { directory: string; bucket: string }, commit: (ref: StorageRef) => void): FieldUpload {
  const client = useSupatype()
  const [uploading, setUploading] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // The latest target and commit, read when an upload runs, so `upload` itself never changes.
  const latest = useRef({ target, commit })
  latest.current = { target, commit }
  const upload = useCallback(async (file: File): Promise<void> => {
    const { target, commit: done } = latest.current
    setUploading(true)
    setProblem(null)
    try {
      done(await uploadToBucket(client, target, file))
    } catch (err) {
      setProblem(messageOf(err, "The upload failed"))
    } finally {
      setUploading(false)
    }
  }, [client])
  return { uploading, upload, problem }
}
