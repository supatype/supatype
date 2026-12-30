import React, { useEffect, useLayoutEffect, useState } from "react"
import type { ModelConfig } from "../../config.js"
import { PatternModelContext } from "../../hooks/usePatterns.js"
import { useRecordEditor, type RecordEditorState } from "../../hooks/useRecordEditor.js"
import type { SitePanelState, SiteTarget } from "../../hooks/useSiteEditing.js"
import { recordHref } from "../../lib/record-key.js"
import { namedRecordTitle } from "../../lib/record-title.js"
import { PublishError } from "../../views/GalleyView.js"
import { AutoSaveNotes } from "../AutoSaveControl.js"
import { useShowsProjectRows } from "../ElevatedModeBanner.js"
import { ErrorBanner } from "../ErrorBanner.js"
import { GalleyActions } from "../GalleyActions.js"
import { GalleySidebar } from "../GalleySidebar.js"
import { InspectorScope } from "../InspectorScope.js"
import { usePublishing, type Publishing } from "../PublishBar.js"
import { RecordPrompts } from "../RecordQuestions.js"
import { Button } from "../ui.js"
import { SitePageLink, useShowField } from "./SitePageLink.js"
import { OpenFullButton, saveWords, SitePanelHead, SitePanelMessage } from "./SitePanelHead.js"

interface BodyProps {
  panel: SitePanelState
  target: SiteTarget
  model: ModelConfig
  close: () => void
}

/** The record the panel holds, as the edit view works with it: the same hook, saving by itself. */
function useSiteRecord({ panel, target, model }: BodyProps): RecordEditorState {
  const record = useRecordEditor({
    model,
    recordId: target.recordId,
    draft: target.draft,
    autoSave: true,
    onCreated: (id, draft) => { panel.created(target, id, draft) },
    onNavigate: panel.openPath,
    onWritten: (change) => { panel.written(target, change) },
  })
  useLayoutEffect(() => {
    panel.handle.current = {
      // A new record is never saved by itself, so leaving one with anything in it asks.
      leave: () => (target.recordId === undefined ? Promise.resolve(!record.dirty) : record.autosave.flush()),
      forget: record.forget,
    }
  })
  return record
}

/** What the record is called in the panel: its title, or the model's name where it has none. */
function headingOf(model: ModelConfig, record: RecordEditorState, isCreate: boolean): { title: string; heading: string } {
  if (isCreate) return { title: model.label, heading: `New ${model.label.toLowerCase()}` }
  const { currentLocale, defaultLocale } = record.form
  const title = namedRecordTitle(model, record.values, currentLocale, defaultLocale)
  return title === null ? { title: model.label, heading: model.label } : { title, heading: `${model.label}: ${title}` }
}

export function SiteRecordBody(props: BodyProps): React.ReactElement {
  const { panel, target, model, close } = props
  useShowsProjectRows()
  const record = useSiteRecord(props)
  const publishing = usePublishing(record.publishing)
  const [deleting, setDeleting] = useState(false)
  const isCreate = target.recordId === undefined
  const { title, heading } = headingOf(model, record, isCreate)
  useEffect(() => { panel.titled(title) }, [title])

  if (record.loading) return <SitePanelMessage heading={model.label} close={close}>Loading...</SitePanelMessage>
  if (record.notFound) return <SitePanelMessage heading={model.label} close={close}>This {model.label.toLowerCase()} is no longer there.</SitePanelMessage>
  return (
    <>
      <RecordHead {...props} record={record} publishing={publishing} heading={heading} askDelete={() => { setDeleting(true) }} />
      <RecordNotes {...props} record={record} publishing={publishing} />
      <RecordFields {...props} record={record} publishing={publishing} />
      <RecordPrompts
        record={record}
        deleting={{ asked: deleting, close: () => { setDeleting(false) }, gone: () => { panel.deleted(target) } }}
      />
    </>
  )
}

type Shown = BodyProps & { record: RecordEditorState; publishing: Publishing | null }

function RecordHead({ panel, target, model, close, record, publishing, heading, askDelete }: Shown & { heading: string; askDelete: () => void }): React.ReactElement {
  const { recordId } = target
  const { autosave, undo, refusal, fields, savedNoticeAt, saving } = record
  // Without drafts every save is what visitors read.
  const live = panel.live && model.versions?.drafts !== true
  const words = saveWords({ saving, unsaved: recordId !== undefined && autosave.unsaved, waiting: autosave.waiting, refused: refusal.error !== null, saved: savedNoticeAt !== null, live })
  return (
    <SitePanelHead heading={heading} close={close} state={words}>
      {undo !== null && <Button size="sm" onClick={undo}>Undo</Button>}
      {recordId === undefined && fields.canWrite && <Button variant="primary" size="sm" disabled={saving} onClick={record.save}>Create</Button>}
      <GalleyActions bar={{ views: null, saving, savedAt: null }} publishing={publishing} actions={{ ...(fields.deletable && { onDelete: askDelete }) }} />
      {fields.insertable && <Button variant="ghost" size="sm" onClick={() => { panel.add(model, target.name) }}>Add another {model.label.toLowerCase()}</Button>}
      {recordId !== undefined && <OpenFullButton open={() => { panel.openPath(recordHref(model, recordId)) }} />}
    </SitePanelHead>
  )
}

function RecordNotes({ record, publishing }: Shown): React.ReactElement {
  const { error, details } = record.refusal
  return (
    <div className="px-4 pt-2 empty:hidden">
      <PublishError publishing={publishing} />
      {error !== null && <ErrorBanner message={error} details={details} />}
      <AutoSaveNotes waiting={record.autosave.waiting} restored={record.restored} />
    </div>
  )
}

/** Galley's sidebar with every field in it, and the record's end of the page beside it. */
function RecordFields({ panel, target, model, record, publishing }: Shown): React.ReactElement {
  const { form, fields } = record
  const within = useShowField(panel.wanted)
  return (
    <PatternModelContext.Provider value={model.name}>
      <InspectorScope resetKey={`${target.seq}|${form.currentLocale}`}>
        <div ref={within}>
          <GalleySidebar
            model={model.name}
            form={form}
            fields={{ beside: form.fields, column: [] }}
            metaFields={fields.metaFields}
            publishing={publishing}
            canCopy={fields.canWrite}
          />
        </div>
        {record.read && panel.frame.previewUrl !== "" && <SitePageLink panel={panel} target={target} form={form} canWrite={fields.canWrite} />}
      </InspectorScope>
    </PatternModelContext.Provider>
  )
}
