import React from "react"
import type { FieldConfig } from "../config.js"
import type { RecordEditorState } from "../hooks/useRecordEditor.js"
import { DestructiveAnswers, Dialog } from "./ui.js"

/** The questions asked over the form: saving an incomplete draft, and deleting. */
export function RecordPrompts({ record, deleting }: {
  record: RecordEditorState
  deleting: { asked: boolean; close: () => void; gone: () => void }
}): React.ReactElement {
  return (
    <>
      {record.incomplete !== null && (
        <IncompleteDraftQuestion fields={record.incomplete} act={record.saveIncomplete} onClose={record.dismissIncomplete} />
      )}
      {deleting.asked && (
        <DeleteQuestion
          title={record.title}
          act={() => { void record.remove().then((gone) => { if (gone) deleting.gone() }) }}
          onClose={deleting.close}
        />
      )}
    </>
  )
}

/** The question Delete asks, naming the record as Unpublish does. */
export function DeleteQuestion({ title, act, onClose }: { title: string; act: () => void; onClose: () => void }): React.ReactElement {
  return (
    <Dialog role="alertdialog" title={`Delete "${title}"?`} actions={<DestructiveAnswers label="Delete" act={act} onClose={onClose} />}>
      <p>It is deleted for good. This cannot be undone.</p>
    </Dialog>
  )
}

/** The question Save draft asks when the draft leaves required fields empty, naming them. */
export function IncompleteDraftQuestion({ fields, act, onClose }: { fields: FieldConfig[]; act: () => void; onClose: () => void }): React.ReactElement {
  const names = fields.map((f) => f.label).join(", ")
  const one = fields.length === 1
  return (
    <Dialog title="Save an incomplete draft?" actions={<DestructiveAnswers label="Save incomplete draft" act={act} onClose={onClose} />}>
      <p>{one ? `${names} is required and empty.` : `These required fields are empty: ${names}.`}</p>
      <p>The draft saves, but it cannot be published until {one ? "it is" : "they are"} filled in.</p>
    </Dialog>
  )
}
