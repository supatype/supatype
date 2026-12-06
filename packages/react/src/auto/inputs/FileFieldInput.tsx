import React, { useRef } from "react"
import { type FieldInputProps } from "./contract.js"
import { useAutoParts } from "../parts.js"
import { cn } from "../style.js"
import { parseStorageRef, type StorageRef } from "../lib/storage-ref.js"
import { firstFileOf, useFieldUpload } from "./hooks/use-field-upload.js"
import { FieldError } from "./field-parts.js"
import { Root } from "../root.js"

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** The stored file: its name and size, and Remove unless read only. */
function StoredFile({ file, onRemove, classNames }: { file: StorageRef; onRemove: (() => void) | null; classNames: FieldInputProps["classNames"] }): React.ReactElement {
  const { Button, Text } = useAutoParts()
  return (
    <div className={cn("flex items-center gap-2", classNames?.item)}>
      <span className="text-[0.85rem] font-medium">{file.path.split("/").pop()}</span>
      {file.size ? <Text tone="muted" className="text-xs">({formatSize(file.size)})</Text> : null}
      {onRemove !== null && (
        <Button type="button" variant="secondary" size="xs" className={classNames?.button} onClick={onRemove}>
          Remove
        </Button>
      )}
    </div>
  )
}

/** A file kept in a storage bucket, uploaded as the signed-in person. */
export function FileFieldInput({ config, value, onChange, readOnly, className, classNames }: FieldInputProps): React.ReactElement {
  const { Button, DropZone, FileInput } = useAutoParts()
  const fileRef = useRef<HTMLInputElement>(null)
  const bucket = config.options?.bucket ?? "files"
  const storageRef = parseStorageRef(value, bucket)
  const { uploading, upload, problem } = useFieldUpload({ directory: config.name, bucket }, onChange)

  return (
    <Root className={className}>
      {storageRef ? (
        <StoredFile file={storageRef} onRemove={readOnly ? null : () => { onChange(null) }} classNames={classNames} />
      ) : (
        <DropZone className="p-4">
          {uploading ? (
            <span>Uploading…</span>
          ) : (
            <Button type="button" variant="secondary" size="xs" className={classNames?.button} onClick={() => { fileRef.current?.click() }} disabled={readOnly}>
              Choose file
            </Button>
          )}
          <FileInput ref={fileRef} aria-label={`${config.label} file`} onFiles={firstFileOf(upload)} />
        </DropZone>
      )}
      {problem !== null && <FieldError className={classNames?.error}>{problem}</FieldError>}
    </Root>
  )
}
