import React, { useId } from "react"
import { Button, Notice, Switch } from "./ui.js"

export interface AutoSaveControlProps {
  choice: { on: boolean; set: (on: boolean) => void }
  /** Saving writes straight to what visitors read: the model keeps no drafts. */
  live: boolean
  /** Puts back what the last auto save changed; null when there is nothing to put back. */
  undo: (() => void) | null
}

/** The "Auto save" switch beside Save, and Undo for what it last saved. */
export function AutoSaveControl({ choice, live, undo }: AutoSaveControlProps): React.ReactElement {
  const note = useId()
  return (
    <>
      {undo !== null && <Button variant="ghost" size="sm" onClick={undo}>Undo</Button>}
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Switch label="Auto save" checked={choice.on} onChange={choice.set} {...(live && { "aria-describedby": note })} />
        <span aria-hidden="true">Auto save</span>
        {live && <span id={note} className="max-sm:sr-only">(changes go live at once)</span>}
      </span>
    </>
  )
}

/** What auto save has to say above the form: why it is waiting, or that unsaved changes came back. */
export function AutoSaveNotes({ waiting, restored }: { waiting: string | null; restored: boolean }): React.ReactElement {
  return (
    <>
      {restored && <Notice>You left before these changes were saved. They are back in the form, still unsaved.</Notice>}
      {waiting !== null && <p role="status" className="mb-3 text-xs text-muted-foreground">Not saved yet: {waiting}</p>}
    </>
  )
}
