import React, { useRef } from "react"
import type { BridgeLocale } from "@supatype/client/bindings"
import { useFrameBridge } from "../hooks/useFrameBridge.js"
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

export function LivePreviewPane({ previewUrl, values, model, locale, awaitingFirstSave }: LivePreviewPaneProps): React.ReactElement {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  useFrameBridge({ ref: iframeRef, previewUrl }, { modelName: model.name, values, locale })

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
