import { useEffect, useMemo, useRef, type RefObject } from "react"
import {
  livePreviewMessage,
  localeMessage,
  originOf,
  parseBridgeMessage,
  type BridgeLocale,
  type BridgeMessage,
} from "@supatype/client/bindings"

/**
 * True when `event` came from the framed page itself: the frame's own window, at the preview
 * page's origin. Both checks, as the page makes of Studio, so a message from another window or
 * another site is never believed whatever it says.
 */
export function isFromFrame(event: MessageEvent, frame: Window | null | undefined, targetOrigin: string | null): boolean {
  return frame !== null && frame !== undefined && event.source === frame && event.origin === targetOrigin
}

/** The origin the preview page loads from. Null when rendered on a server: no frame, and nothing to resolve against. */
export function usePreviewOrigin(previewUrl: string): string | null {
  return useMemo(
    () => (typeof window === "undefined" ? null : originOf(previewUrl, window.location.href)),
    [previewUrl],
  )
}

/** Post `message` to the frame at the preview page's origin, never "*"; nothing when there is no frame yet. */
export function useFramePost(
  iframeRef: RefObject<HTMLIFrameElement | null>,
  targetOrigin: string | null,
): (message: BridgeMessage) => void {
  return (message) => {
    const target = iframeRef.current?.contentWindow
    if (target && targetOrigin !== null) target.postMessage(message, targetOrigin)
  }
}

/** The size the frame is drawn at against its own: a host may draw it smaller with a CSS transform. */
export function frameScale(frame: HTMLIFrameElement): number {
  return frame.offsetWidth > 0 ? frame.getBoundingClientRect().width / frame.offsetWidth : 1
}

/** The frame Studio created, and the address it loaded. */
export interface PreviewFrame {
  ref: RefObject<HTMLIFrameElement | null>
  previewUrl: string
}

/** What the page is kept in step with: the record's unsaved values and the language being edited. */
export interface FrameData {
  modelName: string
  values: Record<string, unknown>
  locale: BridgeLocale
}

/**
 * Keep the framed preview page in step with the form: its values and the language being edited.
 *
 * Addressed to the preview page's origin, not "*": the values are unsaved, and whatever else the
 * frame might hold by the time a message is sent (a redirect, a navigation) must not receive them.
 *
 * Sending on a change alone is not enough. The first send happens before the frame has loaded, to
 * a window still at about:blank, and the browser drops it; a frame that navigates starts empty
 * again. So the page says `ready` when it loads and the answer is the current values, in full.
 *
 * `onMessage` hears every valid message from the frame, after a `ready` has been answered, so a
 * canvas can say more to a page that has just been given its record. Returns the frame's poster.
 */
export function useFrameBridge(
  frame: PreviewFrame,
  data: FrameData,
  onMessage?: (message: BridgeMessage) => void,
): (message: BridgeMessage) => void {
  const targetOrigin = usePreviewOrigin(frame.previewUrl)
  const post = useFramePost(frame.ref, targetOrigin)
  const current = useRef({ data, onMessage, post })
  current.current = { data, onMessage, post }
  const sentLocale = useRef<string | null>(null)

  const postValues = (): void => {
    const { modelName, values, locale } = current.current.data
    current.current.post(livePreviewMessage(modelName, values, locale))
  }

  useEffect(() => {
    // A change of language says so first, then the values read in it.
    const { locale } = data
    const language = `${locale.locale}\n${locale.defaultLocale}`
    if (sentLocale.current !== null && sentLocale.current !== language) {
      post(localeMessage(locale.locale, locale.defaultLocale))
    }
    sentLocale.current = language
    postValues()
  }, [frame.ref, data.values, data.modelName, data.locale.locale, data.locale.defaultLocale, targetOrigin])

  useEffect(() => {
    const listener = (event: MessageEvent): void => {
      if (!isFromFrame(event, frame.ref.current?.contentWindow, targetOrigin)) return
      const message = parseBridgeMessage(event.data)
      if (message === null) return
      if (message.type === "supatype:ready") postValues()
      current.current.onMessage?.(message)
    }
    window.addEventListener("message", listener)
    return () => { window.removeEventListener("message", listener) }
  }, [frame.ref, targetOrigin])

  return post
}
