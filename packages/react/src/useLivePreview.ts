"use client"

import { useState, useEffect, useRef, useContext } from "react"
import { isCallerValue, parseBridgeMessage, previewMessageOf, readyMessage } from "@supatype/client/bindings"
import { SupatypeContext } from "./context.js"
import { studioUrlsKey, trustedStudioOrigins, warnRefusedOrigin, type StudioOrigins } from "./live-preview-message.js"

export interface UseLivePreviewOptions<TData> {
  /** The initial/server data to display when not in preview mode. */
  initialData: TData
  /**
   * Optional model name filter, only accept preview data for this model. The name as the schema
   * declares it (`"Post"`), which is what Studio sends, not the table name.
   */
  model?: string
  /**
   * Where Studio is served, as a URL or origin, or a list of them. Only messages from these origins
   * are applied.
   *
   * Defaults to the origin of the `<SupatypeProvider>` client's URL, since Studio is served at
   * `/studio/` on the project's API URL, plus `https://studio.supatype.com` when that URL is a
   * Cloud project (`<ref>.supatype.io`). Set it when Studio lives elsewhere, or when this page has
   * no provider: with neither, every preview message is ignored. Naming any origin replaces the
   * defaults.
   */
  studioOrigin?: StudioOrigins
}

export interface UseLivePreviewResult<TData> {
  /** The current data: either live preview data or initial data. */
  data: TData
  /** Whether the component is currently receiving live preview updates. */
  isPreview: boolean
  /** The language the editor is looking at in Studio; null until Studio says, and outside preview. */
  locale: string | null
  /** The language a missing translation falls back to; null until Studio says. */
  defaultLocale: string | null
}

interface StudioLocale {
  locale: string | null
  defaultLocale: string | null
}

const NO_LOCALE: StudioLocale = { locale: null, defaultLocale: null }

/** Tell Studio this page has loaded, so it answers with the current values. Only a framed page has a Studio to tell. */
function announceReady(trusted: ReadonlySet<string>): void {
  if (window.parent === window) return
  // One post per trusted origin: the browser delivers it only where the parent's origin matches,
  // and the message holds nothing a stranger could use.
  for (const origin of trusted) window.parent.postMessage(readyMessage(["live"]), origin)
}

/** The editing language a `supatype:locale` message carries, when `data` is one. */
function localeOf(data: unknown): StudioLocale | null {
  const message = parseBridgeMessage(data)
  return message?.type === "supatype:locale" ? { locale: message.locale, defaultLocale: message.defaultLocale } : null
}

/**
 * Hook for receiving live preview updates from the Supatype admin panel.
 *
 * When the admin panel's edit view is open with Live Preview enabled,
 * it sends `postMessage` events with form data as the editor types.
 * This hook receives those events and returns the live data, with the language being edited. A
 * message is applied only when it comes from the window framing this page, at a Studio origin (see
 * `studioOrigin`). On mount, a framed page tells Studio it is ready and Studio answers with the
 * current values, so nothing waits for the first keystroke.
 *
 * @example
 * ```tsx
 * function BlogPost({ post }: { post: Post }) {
 *   const { data, isPreview } = useLivePreview({ initialData: post, model: "Post" })
 *   return (
 *     <article>
 *       {isPreview && <div className="preview-badge">Preview</div>}
 *       <h1>{data.title}</h1>
 *       <div>{data.body}</div>
 *     </article>
 *   )
 * }
 * ```
 */
export function useLivePreview<TData>(
  opts: UseLivePreviewOptions<TData>,
): UseLivePreviewResult<TData> {
  const [previewData, setPreviewData] = useState<TData | null>(null)
  const [language, setLanguage] = useState<StudioLocale>(NO_LOCALE)
  const initialRef = useRef(opts.initialData)
  initialRef.current = opts.initialData
  const urlsKey = studioUrlsKey(opts.studioOrigin, useContext(SupatypeContext)?.url)
  const warned = useRef(new Set<string>())

  useEffect(() => {
    const trusted = trustedStudioOrigins(urlsKey)
    // Applied only when the framing window sent it, from an origin Studio is served at.
    const handler = (event: MessageEvent): void => {
      const msg = previewMessageOf(event.data)
      const locale = msg === null ? localeOf(event.data) : null
      if ((msg === null && locale === null) || event.source !== window.parent) return
      if (!trusted.has(event.origin)) return warnRefusedOrigin(event.origin, warned.current)
      if (locale !== null) return setLanguage(locale)
      if (msg === null || (opts.model && msg.model !== opts.model)) return
      if (!isCallerValue<TData>(msg.data)) return
      setPreviewData(msg.data)
      setLanguage({ locale: msg.locale, defaultLocale: msg.defaultLocale })
    }
    window.addEventListener("message", handler)
    announceReady(trusted)
    return () => { window.removeEventListener("message", handler) }
  }, [opts.model, urlsKey])

  return { data: previewData ?? initialRef.current, isPreview: previewData !== null, ...language }
}
