import React, { useState, useRef, useEffect } from "react"
import { useSupatype } from "../../context.js"
import { type FieldInputProps } from "./contract.js"
import { useInputParts } from "./parts.js"
import { cn, tk } from "./style.js"
import { BucketPickerModal } from "./BucketPicker.js"
import { FieldError } from "./field-parts.js"
import { firstFileOf, useFieldUpload } from "./hooks/use-field-upload.js"
import { getLocalizedEditValue, setLocalizedFieldValue } from "./lib/localized-field.js"
import { parseStorageRef, type StorageHolder, type StorageRef } from "./lib/storage-ref.js"

function publicUrl(client: StorageHolder, ref: StorageRef): string {
  return client.storage.from(ref.bucket).getPublicUrl(ref.path).data.publicUrl
}

/**
 * Where an image in storage can be shown from: the object downloaded into a blob URL, so a private
 * bucket previews too, or its public URL when the download is refused. Null for no image.
 */
function useStoragePreview(client: StorageHolder, ref: StorageRef | null): string | null {
  const [blob, setBlob] = useState<string | null>(null)
  const bucket = ref?.bucket
  const path = ref?.path
  useEffect(() => {
    if (bucket === undefined || path === undefined) {
      setBlob(null)
      return
    }
    let blobUrl: string | null = null
    let cancelled = false
    void (async () => {
      const { data, error } = await client.storage.from(bucket).download(path)
      if (cancelled) return
      if (data) {
        blobUrl = URL.createObjectURL(data)
        setBlob(blobUrl)
      } else if (error) {
        setBlob(publicUrl(client, { bucket, path }))
      }
    })()
    return () => {
      cancelled = true
      if (blobUrl) URL.revokeObjectURL(blobUrl)
    }
  }, [client, bucket, path])
  if (bucket === undefined || path === undefined) return null
  return blob ?? publicUrl(client, { bucket, path })
}

const THUMB = cn("h-[60px] w-[60px] rounded-md border object-cover sm:h-20 sm:w-20", tk.borderBorder)

/** What the image controls do: open the picker, choose a file to upload, and clear the image. */
interface ImageActions {
  pick: () => void
  choose: () => void
  remove: () => void
}

/** This locale's image, with Replace and Remove. */
function ImagePreview({ url, actions, readOnly, buttonClassName }: { url: string; actions: ImageActions; readOnly: boolean; buttonClassName: string | undefined }): React.ReactElement {
  const { Button } = useInputParts()
  return (
    <div className="flex items-center gap-3">
      <img src={url} alt="" className={THUMB} />
      {!readOnly && (
        <div className="flex flex-col gap-1.5">
          <Button type="button" variant="secondary" size="xs" className={buttonClassName} onClick={actions.pick}>Replace</Button>
          <Button type="button" variant="secondary" size="xs" className={buttonClassName} onClick={actions.remove}>Remove</Button>
        </div>
      )}
    </div>
  )
}

/** The default locale's image, faded, shown while this locale has none of its own. */
function FallbackPreview({ url, hint, actions, readOnly, buttonClassName }: { url: string; hint: string; actions: ImageActions; readOnly: boolean; buttonClassName: string | undefined }): React.ReactElement {
  const { Button } = useInputParts()
  return (
    <div className="flex items-center gap-3 opacity-85">
      <img src={url} alt="" className={cn(THUMB, "opacity-55")} />
      <div className="flex flex-col gap-2">
        <span className={cn("max-w-56 text-[0.8rem]", tk.textMutedForeground)}>{hint}</span>
        {!readOnly && (
          <div className="flex flex-col gap-1.5">
            <Button type="button" variant="secondary" size="xs" className={buttonClassName} onClick={actions.choose}>Upload for this locale</Button>
            <Button type="button" variant="secondary" size="xs" className={buttonClassName} onClick={actions.pick}>Select from bucket</Button>
          </div>
        )}
      </div>
    </div>
  )
}

/** No image yet: drop one here, upload one, or pick one from the bucket. */
function UploadPrompt({ uploading, actions, readOnly, buttonClassName }: { uploading: boolean; actions: ImageActions; readOnly: boolean; buttonClassName: string | undefined }): React.ReactElement {
  const { Button } = useInputParts()
  if (uploading) return <span>Uploading…</span>
  return (
    <>
      <span>Drag an image here, or</span>
      <Button type="button" variant="secondary" size="xs" className={buttonClassName} onClick={actions.choose} disabled={readOnly}>Upload</Button>
      <Button type="button" variant="secondary" size="xs" className={buttonClassName} onClick={actions.pick} disabled={readOnly}>Select from bucket</Button>
    </>
  )
}

/**
 * Dragging an image over the field lights it, and dropping it uploads it. A read-only field takes
 * no drop: it neither lights nor uploads, as its buttons are disabled.
 */
function useImageDrop(readOnly: boolean, upload: (file: File) => Promise<void>): { over: boolean; handlers: React.HTMLAttributes<HTMLDivElement> } {
  const [over, setOver] = useState(false)
  if (readOnly) return { over: false, handlers: {} }
  return {
    over,
    handlers: {
      onDragOver: (e) => { e.preventDefault(); setOver(true) },
      onDragLeave: () => { setOver(false) },
      onDrop: (e) => {
        e.preventDefault()
        setOver(false)
        const file = e.dataTransfer.files[0]
        if (file && file.type.startsWith("image/")) void upload(file)
      },
    },
  }
}

/** The field's value in this locale, the default locale's when this one has none, and how to set it. */
function useLocaleImage(props: FieldInputProps, bucket: string): { own: StorageRef | null; fallback: StorageRef | null; commit: (ref: StorageRef | null) => void } {
  const { config, value, onChange, currentLocale = "en", defaultLocale = "en" } = props
  const own = parseStorageRef(getLocalizedEditValue(value, config.localized, currentLocale), bucket)
  const fallbackValue = config.localized && currentLocale !== defaultLocale && !own ? getLocalizedEditValue(value, true, defaultLocale) : null
  return {
    own,
    fallback: parseStorageRef(fallbackValue, bucket),
    commit: (ref) => { onChange(setLocalizedFieldValue(value, config.localized, currentLocale, ref)) },
  }
}

/** What the field shows: this locale's image, else the default locale's, else the drop zone. */
interface ImageView {
  ownUrl: string | null
  fallbackUrl: string | null
  hint: string
  uploading: boolean
  over: boolean
  readOnly: boolean
  buttonClassName: string | undefined
}

function ImageBody({ view, actions, fileInput }: { view: ImageView; actions: ImageActions; fileInput: React.ReactNode }): React.ReactElement {
  const { DropZone } = useInputParts()
  const { readOnly, buttonClassName } = view
  if (view.ownUrl !== null) return <ImagePreview url={view.ownUrl} actions={actions} readOnly={readOnly} buttonClassName={buttonClassName} />
  if (view.fallbackUrl !== null) {
    return (
      <>
        <FallbackPreview url={view.fallbackUrl} hint={view.hint} actions={actions} readOnly={readOnly} buttonClassName={buttonClassName} />
        {fileInput}
      </>
    )
  }
  return (
    <DropZone active={view.over}>
      <UploadPrompt uploading={view.uploading} actions={actions} readOnly={readOnly} buttonClassName={buttonClassName} />
      {fileInput}
    </DropZone>
  )
}

/** An image kept in a storage bucket: uploaded, dropped or picked, shown as a thumbnail. */
export function ImageInput(props: FieldInputProps): React.ReactElement {
  const { config, readOnly, defaultLocale = "en", localePlaceholder, className, classNames } = props
  const client = useSupatype()
  const { FileInput } = useInputParts()
  const fileRef = useRef<HTMLInputElement>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const bucket = config.options?.bucket ?? "images"
  const { own, fallback, commit } = useLocaleImage(props, bucket)
  const ownUrl = useStoragePreview(client, own)
  const fallbackUrl = useStoragePreview(client, fallback)
  const { uploading, upload, problem } = useFieldUpload({ directory: config.name, bucket }, commit)
  const drop = useImageDrop(readOnly, upload)
  const actions: ImageActions = { pick: () => { setPickerOpen(true) }, choose: () => { fileRef.current?.click() }, remove: () => { commit(null) } }
  const hint = localePlaceholder ?? `Showing ${defaultLocale} version, upload to override`
  const view = { ownUrl: own ? ownUrl : null, fallbackUrl: fallback ? fallbackUrl : null, hint, uploading, over: drop.over, readOnly, buttonClassName: classNames?.button }

  return (
    <div className={className}>
      <div data-drag-over={drop.over || undefined} {...drop.handlers}>
        <ImageBody view={view} actions={actions} fileInput={<FileInput ref={fileRef} accept="image/*" aria-label={`Upload ${config.label}`} onFiles={firstFileOf(upload)} />} />
      </div>
      {problem !== null && <FieldError className={classNames?.error}>{problem}</FieldError>}
      {pickerOpen && <BucketPickerModal bucket={bucket} onSelect={(ref) => { commit(ref); setPickerOpen(false) }} onClose={() => { setPickerOpen(false) }} />}
    </div>
  )
}
