import React from "react"
import { FullAccessBadge } from "../ElevatedModeBanner.js"
import { IconX } from "../icons.js"
import { Button, IconButton } from "../ui.js"

export interface SitePanelHeadProps {
  heading: string
  close: () => void
  /** What the panel says about saving; empty while there is nothing to say. */
  state?: string | undefined
  /** The buttons under the heading: Undo, another record, the full editor, publishing. */
  children?: React.ReactNode
}

/** The panel's top: what is open, how saving stands, and what can be done with it. */
export function SitePanelHead({ heading, close, state = "", children }: SitePanelHeadProps): React.ReactElement {
  return (
    <header className="sticky top-0 z-10 flex flex-col gap-2 border-b border-border bg-card p-3">
      <div className="flex items-start gap-2">
        <h2 className="min-w-0 flex-1 break-words text-sm font-semibold text-foreground">{heading}</h2>
        <FullAccessBadge />
        <IconButton label="Close" onClick={close}><IconX size={14} /></IconButton>
      </div>
      <p role="status" className="text-xs text-muted-foreground empty:hidden">{state}</p>
      {children !== undefined && <div className="flex flex-wrap items-center gap-1">{children}</div>}
    </header>
  )
}

/** A panel with nothing to edit: an unknown name, a record that has gone, or one still being read. */
export function SitePanelMessage({ heading, close, children }: {
  heading: string
  close: () => void
  children: React.ReactNode
}): React.ReactElement {
  return (
    <>
      <SitePanelHead heading={heading} close={close} />
      <p className="p-4 text-sm text-muted-foreground">{children}</p>
    </>
  )
}

/** "Open in full editor", for a record that exists. */
export function OpenFullButton({ open }: { open: () => void }): React.ReactElement {
  return <Button variant="ghost" size="sm" onClick={open}>Open in full editor</Button>
}

export interface SaveState {
  saving: boolean
  unsaved: boolean
  waiting: string | null
  refused: boolean
  saved: boolean
  /** What is saved is what visitors read. */
  live: boolean
}

/** How saving stands, in a few words. */
export function saveWords({ saving, unsaved, waiting, refused, saved, live }: SaveState): string {
  if (saving) return "Saving..."
  if (waiting !== null) return "Not saved yet"
  if (unsaved) return refused ? "Not saved" : "Saving..."
  if (!saved) return ""
  return live ? "Saved. Visitors see this now" : "Saved"
}
