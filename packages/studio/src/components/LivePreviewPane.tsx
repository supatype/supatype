import React, { useRef, useEffect, useMemo } from "react"
import {
  livePreviewMessage,
  localeMessage,
  originOf,
  parseBridgeMessage,
  type BridgeLocale,
  type BridgeMessage,
} from "@supatype/client/bindings"
import type { ModelConfig } from "../config.js"
import { ButtonLink, Card } from "./ui.js"

interface LivePreviewPaneProps {
  /** Where this record renders, resolved by the view so both halves agree on one address. */
  previewUrl: string
  values: Record<string, unknown>
  model: ModelConfig
  /** The language being edited, sent with the values so the page can show the same one. */
  locale: BridgeLocale
  /**
   * True while creating, when the record has no row yet.
   *
   * The pane used to load the project's preview page anyway, and that page reasonably answers
   * "this needs a preview link, use Share a preview" for a record it cannot find. On the create
   * screen that instruction cannot be followed: `SharePreview` mounts only in the edit view,
   * because a link is minted against a row id that does not exist yet. So the reader was told to
   * use a control that was not on the screen, which reads as a missing feature rather than as a
   * missing save.
   */
  awaitingFirstSave: boolean
}

/**
 * True when `event` came from the framed page itself: the frame's own window, at the preview
 * page's origin. Both checks, as the page makes of Studio, so a message from another window or
 * another site is never believed whatever it says.
 */
function isFromFrame(event: MessageEvent, frame: Window | null | undefined, targetOrigin: string | null): boolean {
  return frame !== null && frame !== undefined && event.source === frame && event.origin === targetOrigin
}

/** The page's messages that need an answer. Only `ready` does today; the rest belong to the canvas. */
function readyOf(data: unknown): BridgeMessage | null {
  const message = parseBridgeMessage(data)
  return message?.type === "supatype:ready" ? message : null
}

/** The origin the preview page loads from. Null when rendered on a server: no frame, and nothing to resolve against. */
function usePreviewOrigin(previewUrl: string): string | null {
  return useMemo(
    () => (typeof window === "undefined" ? null : originOf(previewUrl, window.location.href)),
    [previewUrl],
  )
}

/** Post `message` to the frame at the preview page's origin, never "*"; nothing when there is no frame yet. */
function useFramePost(
  iframeRef: React.RefObject<HTMLIFrameElement | null>,
  targetOrigin: string | null,
): (message: BridgeMessage) => void {
  return (message) => {
    const target = iframeRef.current?.contentWindow
    if (target && targetOrigin !== null) target.postMessage(message, targetOrigin)
  }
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
 */
function useFrameBridge(
  iframeRef: React.RefObject<HTMLIFrameElement | null>,
  previewUrl: string,
  modelName: string,
  values: Record<string, unknown>,
  locale: BridgeLocale,
): void {
  const targetOrigin = usePreviewOrigin(previewUrl)
  const post = useFramePost(iframeRef, targetOrigin)
  const current = useRef({ modelName, values, locale })
  current.current = { modelName, values, locale }
  const sentLocale = useRef<string | null>(null)

  const postValues = (): void => {
    post(livePreviewMessage(current.current.modelName, current.current.values, current.current.locale))
  }

  useEffect(() => {
    // A change of language says so first, then the values read in it.
    const language = `${locale.locale}\n${locale.defaultLocale}`
    if (sentLocale.current !== null && sentLocale.current !== language) {
      post(localeMessage(locale.locale, locale.defaultLocale))
    }
    sentLocale.current = language
    postValues()
  }, [iframeRef, values, modelName, locale.locale, locale.defaultLocale, targetOrigin])

  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      if (!isFromFrame(event, iframeRef.current?.contentWindow, targetOrigin)) return
      if (readyOf(event.data) !== null) postValues()
    }
    window.addEventListener("message", onMessage)
    return () => { window.removeEventListener("message", onMessage) }
  }, [iframeRef, targetOrigin])
}

export function LivePreviewPane({ previewUrl, values, model, locale, awaitingFirstSave }: LivePreviewPaneProps): React.ReactElement {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  useFrameBridge(iframeRef, previewUrl, model.name, values, locale)

  if (awaitingFirstSave) {
    // No "Open in new tab" either: it would lead to the same page saying the same thing.
    return (
      <PreviewCard>
        <div className="p-8 text-center text-sm text-muted-foreground">
          Save this {model.label.toLowerCase()} to preview it. The first save creates the record and
          its first draft, and the option to share a preview link appears with them.
        </div>
      </PreviewCard>
    )
  }

  return (
    <PreviewCard action={<ButtonLink size="xs" href={previewUrl} target="_blank" rel="noopener noreferrer">Open in new tab</ButtonLink>}>
      <iframe ref={iframeRef} src={previewUrl} className="block h-[350px] w-full border-0 lg:h-[500px]" title="Live preview" sandbox="allow-scripts allow-same-origin" />
    </PreviewCard>
  )
}

/** The pane's frame: a "Live Preview" bar, with an action at its end when there is one, over the body. */
function PreviewCard({ action, children }: { action?: React.ReactNode; children: React.ReactNode }): React.ReactElement {
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between border-b border-border bg-secondary px-3 py-2">
        <span className="text-xs font-semibold text-muted-foreground">Live Preview</span>
        {action}
      </div>
      {children}
    </Card>
  )
}
