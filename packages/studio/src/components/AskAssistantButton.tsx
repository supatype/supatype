import React, { useState } from "react"
import { useStudioAssistant } from "../hooks/useStudioAssistant.js"
import type { GalleySubject } from "../lib/galley-subject.js"
import type { StudioAssistant, StudioAssistantSubject } from "../types.js"
import { useBlockInspector, type InspectedBlock } from "./block-inspector.js"
import { LeaveUnsavedQuestion } from "./LeaveUnsavedQuestion.js"
import { Button } from "./ui.js"

/** Which kind of thing Galley has open, its saved id, and whether the form holds unsaved edits. */
export interface GalleyEditing {
  kind: StudioAssistantSubject["kind"]
  recordId?: string | undefined
  unsaved: boolean
}

/** What is open in Galley: the model or global, its title as the form holds it, and its state. */
export interface OpenInGalley {
  subject: GalleySubject
  title: string
  editing: GalleyEditing
}

function subjectOf({ subject, title, editing }: OpenInGalley, block: InspectedBlock | null): StudioAssistantSubject {
  const { kind, recordId } = editing
  // A global has no title column: what it is called is its title.
  const name = kind === "global" ? subject.label : title
  return {
    kind,
    model: subject.name,
    ...(recordId !== undefined && { recordId }),
    ...(name !== "" && { title: name }),
    ...(block?.source !== undefined && { block: { ...block.source, path: [...(block.path ?? [])] } }),
  }
}

/** The host's assistant in Galley's top bar, or nothing for a host that gives none. */
export function AskAssistantButton({ open }: { open: OpenInGalley }): React.ReactElement | null {
  const assistant = useStudioAssistant()
  return assistant === undefined ? null : <AskButton assistant={assistant} open={open} />
}

function AskButton({ assistant, open }: { assistant: StudioAssistant; open: OpenInGalley }): React.ReactElement {
  const { inspected } = useBlockInspector()
  const [leaving, setLeaving] = useState(false)
  const { subject, editing } = open
  const ask = (): void => {
    setLeaving(false)
    assistant.ask(subjectOf(open, inspected))
  }
  return (
    <>
      {/* Keeps the document's selection, so the block asked about is still the selected one. */}
      <Button variant="secondary" size="sm" onMouseDown={(e) => { e.preventDefault() }} onClick={() => { if (editing.unsaved) setLeaving(true); else ask() }}>
        {assistant.label}
      </Button>
      {leaving && (
        <LeaveUnsavedQuestion
          what={editing.kind === "global" ? subject.label : `This ${subject.label.toLowerCase()}`}
          act={ask}
          onClose={() => { setLeaving(false) }}
        />
      )}
    </>
  )
}
