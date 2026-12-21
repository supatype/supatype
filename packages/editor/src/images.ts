import type React from "react"

/**
 * A stored image: the address a page loads it from, and the storage object it is. `bucket` and
 * `path` are the asset reference; `src` is its public URL, kept so a page can show the image without
 * asking storage. Never a data URL: the editor stores no image inside the document.
 */
export interface EditorImageAsset {
  src: string
  bucket: string
  path: string
  width?: number | undefined
  height?: number | undefined
}

/** What an image picker is given: call `onPick` with the image chosen, or `onClose` to go back. */
export interface ImagePickerProps {
  onPick: (asset: EditorImageAsset) => void
  onClose: () => void
}

/**
 * Where the editor's images come from. Studio and AutoForm pass their own: an upload into the
 * project's image bucket and a picker that browses it. Without it the editor offers no image.
 */
export interface EditorImages {
  /** Upload a file and resolve to the stored image, or reject with why it was refused. */
  upload?: ((file: File) => Promise<EditorImageAsset>) | undefined
  /** A picker over the images already stored. */
  Picker?: React.ComponentType<ImagePickerProps> | undefined
}

/**
 * True for an address an image may be loaded from: http, https, or a path on the page's own site.
 * A data URL, `javascript:` and every other scheme are refused, so a document cannot carry an image
 * inside itself or a script in its source.
 */
export function isSafeImageSrc(src: string): boolean {
  const trimmed = src.trim()
  if (trimmed === "") return false
  // Browsers ignore control characters and spaces inside a scheme, so "java\tscript:" is javascript.
  const compact = [...trimmed].filter((char) => char.charCodeAt(0) > 0x20).join("")
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(compact)
  if (scheme === null) return !compact.startsWith("//")
  const name = scheme[1]?.toLowerCase()
  return name === "http" || name === "https"
}

/** The image's own width and height, read by loading it, or nothing when it does not load in time. */
export function measureImage(src: string, timeoutMs = 5000): Promise<{ width: number; height: number } | undefined> {
  return new Promise((resolve) => {
    if (typeof Image === "undefined") { resolve(undefined); return }
    const image = new Image()
    const timer = setTimeout(() => { resolve(undefined) }, timeoutMs)
    image.onload = () => {
      clearTimeout(timer)
      resolve(image.naturalWidth > 0 ? { width: image.naturalWidth, height: image.naturalHeight } : undefined)
    }
    image.onerror = () => { clearTimeout(timer); resolve(undefined) }
    image.src = src
  })
}
