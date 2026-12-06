import React, { useRef, useState } from "react"
import type { StorageListEntry } from "@supatype/client"
import { useSupatype } from "../../context.js"
import { useInputParts } from "./parts.js"
import { cn } from "./style.js"
import { listedOfTotal, useStorageList, type StorageListing } from "./hooks/use-storage-list.js"
import { useDebouncedValue } from "./hooks/use-debounced-value.js"
import { firstFileOf, useFieldUpload } from "./hooks/use-field-upload.js"
import { IconFolder, IconX } from "./icons.js"
import { FieldError } from "./field-parts.js"
import { resolveStorageObjectPath, type StorageRef } from "./lib/storage-ref.js"

const IMAGE_EXTS = new Set(["jpg", "jpeg", "png", "gif", "webp", "avif", "svg"])

function isImageFileName(name: string): boolean {
  return IMAGE_EXTS.has(name.split(".").pop()?.toLowerCase() ?? "")
}

function isFolder(obj: StorageListEntry): boolean {
  return obj.id === null && obj.metadata == null
}

function isImageFile(obj: StorageListEntry): boolean {
  return !isFolder(obj) && isImageFileName(obj.name)
}

/** Where the picker is: the bucket, the folder inside it, and how to move to another folder. */
interface PickerPlace {
  bucket: string
  prefix: string
  setPrefix: (prefix: string) => void
}

const SECTION_LABEL = "mb-1.5 text-[0.7rem] font-semibold uppercase tracking-wider"

/** A line of muted small print: a section heading, a note, a count. */
function Note({ children, className }: { children: React.ReactNode; className: string }): React.ReactElement {
  const { Text } = useInputParts()
  return <Text as="div" tone="muted" className={className}>{children}</Text>
}

/** The bucket, then each folder down to this one, every one a link back up to it. */
function PickerCrumbs({ place }: { place: PickerPlace }): React.ReactElement {
  const { Text, TextLink } = useInputParts()
  const parts = place.prefix ? place.prefix.split("/") : []
  return (
    <nav aria-label="Folder path" className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-[0.85rem]">
      <TextLink onClick={() => place.setPrefix("")}>{place.bucket}</TextLink>
      {parts.map((crumb, i) => (
        <React.Fragment key={i}>
          <Text tone="muted">/</Text>
          <TextLink onClick={() => place.setPrefix(parts.slice(0, i + 1).join("/"))}>{crumb}</TextLink>
        </React.Fragment>
      ))}
    </nav>
  )
}

/** The folders in this folder, each opening it. */
function PickerFolders({ folders, place }: { folders: StorageListEntry[]; place: PickerPlace }): React.ReactElement | null {
  const { ListButton } = useInputParts()
  if (folders.length === 0) return null
  const open = (name: string): void => place.setPrefix(place.prefix ? `${place.prefix}/${name}` : name)
  return (
    <>
      <Note className={SECTION_LABEL}>Folders</Note>
      <div className="mb-4 flex flex-col gap-1">
        {folders.map((f) => (
          <ListButton key={f.name} className="border" onClick={() => open(f.name)}>
            <IconFolder />
            <span>{f.name}</span>
          </ListButton>
        ))}
      </div>
    </>
  )
}

/** The images in this folder as thumbnails, each picking itself. */
function PickerImages({ images, place, onSelect }: { images: StorageListEntry[]; place: PickerPlace; onSelect: (ref: StorageRef) => void }): React.ReactElement | null {
  const client = useSupatype()
  const { Image, ListButton } = useInputParts()
  if (images.length === 0) return null
  return (
    <>
      <Note className={SECTION_LABEL}>Images</Note>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-2">
        {images.map((f) => {
          const path = resolveStorageObjectPath(place.prefix, f.name)
          return (
            <ListButton key={f.name} title={f.name} className="flex-col p-1.5 text-center" onClick={() => onSelect({ bucket: place.bucket, path })}>
              <Image src={client.storage.from(place.bucket).getPublicUrl(path).data.publicUrl} alt={f.name} className="h-[90px] w-[90px] rounded object-cover" />
              <span className="line-clamp-2 max-w-[100px] break-all text-[0.7rem]">{f.name}</span>
            </ListButton>
          )
        })}
      </div>
    </>
  )
}

/** This folder's contents: its folders, its images, and how many other files it holds. */
function PickerContents({ items, place, onSelect }: { items: StorageListEntry[]; place: PickerPlace; onSelect: (ref: StorageRef) => void }): React.ReactElement {
  if (items.length === 0) return <Note className="py-8 text-center text-sm">No files here yet. Upload one to get started.</Note>
  const others = items.filter((f) => !isFolder(f) && !isImageFile(f)).length
  return (
    <>
      <PickerFolders folders={items.filter(isFolder)} place={place} />
      <PickerImages images={items.filter(isImageFile)} place={place} onSelect={onSelect} />
      {others > 0 && (
        <Note className="mt-2 text-center text-xs">
          {others} non-image file{others !== 1 ? "s" : ""} not shown.
        </Note>
      )}
    </>
  )
}

/** How many of the folder's files are listed, and Load more while the server holds more. */
function PickerPaging({ listing }: { listing: StorageListing }): React.ReactElement {
  const { Button } = useInputParts()
  return (
    <Note className={cn(SECTION_LABEL, "mt-3 flex items-center gap-2")}>
      {listedOfTotal(listing)}
      {listing.more ? (
        <Button type="button" variant="secondary" size="xs" onClick={listing.loadMore} disabled={listing.loadingMore}>
          Load more
        </Button>
      ) : null}
    </Note>
  )
}

/** What the picker's caller hears: an image picked, or the picker closed with none. */
interface PickerOutcome {
  onSelect: (ref: StorageRef) => void
  onClose: () => void
}

/** The picker's top row: where it is, Upload new (waiting while the folder loads), and Close. */
function PickerHeader({ place, outcome, loading }: { place: PickerPlace; outcome: PickerOutcome; loading: boolean }): React.ReactElement {
  const { Button, FileInput, IconButton, Surface } = useInputParts()
  const fileRef = useRef<HTMLInputElement>(null)
  const { uploading, upload, problem } = useFieldUpload({ directory: place.prefix, bucket: place.bucket }, outcome.onSelect)
  return (
    <Surface edge="bottom" className="shrink-0 px-4 py-3">
      <div className="flex items-center gap-3">
        <PickerCrumbs place={place} />
        <div className="flex shrink-0 items-center gap-2">
          <Button type="button" variant="secondary" size="xs" onClick={() => fileRef.current?.click()} disabled={uploading || loading}>
            {uploading ? "Uploading…" : "Upload new"}
          </Button>
          <IconButton label="Close" onClick={outcome.onClose}><IconX /></IconButton>
        </div>
        <FileInput ref={fileRef} accept="image/*" aria-label="Upload new image" onFiles={firstFileOf(upload)} />
      </div>
      {problem !== null && <FieldError>{problem}</FieldError>}
    </Surface>
  )
}

/**
 * Picks an image from the field's bucket, or uploads one into it: a folder at a time, searched by
 * the storage server, a page at a time with more on request. A folder the signed-in person may not
 * list shows the server's refusal.
 */
export function BucketPickerModal({ bucket, onSelect, onClose }: { bucket: string; onSelect: (ref: StorageRef) => void; onClose: () => void }): React.ReactElement {
  const client = useSupatype()
  const { Input, Modal } = useInputParts()
  const [prefix, setPrefix] = useState("")
  const [search, setSearch] = useState("")
  const settledSearch = useDebouncedValue(search.trim(), 300)
  const listing = useStorageList(client, { bucket, prefix, search: settledSearch })
  const items = listing.items.filter((f) => f.name !== ".emptyFolderPlaceholder")
  const place = { bucket, prefix, setPrefix }

  return (
    <Modal label={`Pick an image from ${bucket}`} onClose={onClose}>
      <PickerHeader place={place} outcome={{ onSelect, onClose }} loading={listing.loading} />
      <div className="shrink-0 px-4 pt-3">
        <Input type="search" aria-label="Search this folder" placeholder="Search this folder..." value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {listing.error !== null && <FieldError>{listing.error}</FieldError>}
        {listing.loading ? <Note className="py-8 text-center text-sm">Loading…</Note> : <PickerContents items={items} place={place} onSelect={onSelect} />}
        {!listing.loading ? <PickerPaging listing={listing} /> : null}
      </div>
    </Modal>
  )
}
