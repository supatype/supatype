import React, { useState } from "react"
import { useAdminClient } from "../hooks/useAdminClient.js"
import { useLocale } from "../hooks/useLocale.js"
import { AutoSaveControl, AutoSaveNotes } from "../components/AutoSaveControl.js"
import { LivePreviewPane } from "../components/LivePreviewPane.js"
import { RecordPrompts } from "../components/RecordQuestions.js"
import { SlidePanel } from "../components/SlidePanel.js"
import { Button, PageError } from "../components/ui.js"
import { PublishChangesButton } from "../components/PublishChangesButton.js"
import { StudioGalleyView, type GalleyBar, type GalleyRecordExtras, type GalleySurface } from "./GalleyView.js"
import { modelSubject } from "../lib/galley-subject.js"
import { ModeSwitch } from "../components/ModeSwitch.js"
import { InspectorScope } from "../components/InspectorScope.js"
import { PatternModelContext } from "../hooks/usePatterns.js"
import { surfaceChoices, useEditSurface } from "../hooks/useEditViewMode.js"
import { galleyOffered } from "../lib/galley-fields.js"
import { useImmersive } from "../hooks/useImmersive.js"
import { previewUrlFor } from "../lib/preview-url.js"
import { appOrigin } from "../lib/membership-url.js"
import type { ModelConfig } from "../config.js"
import { useAdminConfig } from "../hooks/useAdminConfig.js"
import { idLabel, recordHref } from "../lib/record-key.js"
import { useShowsProjectRows } from "../components/ElevatedModeBanner.js"
import { duplicateRecord, type RecordDraft } from "../lib/duplicate-record.js"
import { ErrorBanner } from "../components/ErrorBanner.js"
import { useRecordEditor, type RecordEditorState } from "../hooks/useRecordEditor.js"
import { useAutoSavePreference } from "../hooks/useAutoSavePreference.js"

interface EditViewProps {
  model: ModelConfig
  recordId?: string
  /** A create form's starting values and field messages, such as a copy Duplicate could not save. */
  draft?: RecordDraft | undefined
  onNavigate: (path: string, draft?: RecordDraft) => void
}

export function EditView({ model, recordId, draft, onNavigate }: EditViewProps): React.ReactElement {
  // Rows here are read with the service role, so the elevated-access notice applies
  // to this view. See `useShowsProjectRows`.
  useShowsProjectRows()

  const [autoSave, setAutoSave] = useAutoSavePreference()
  const record = useRecordEditor({
    model,
    recordId,
    draft,
    autoSave,
    onCreated: (id, carried) => { onNavigate(recordHref(model, id), carried) },
    onNavigate,
  })
  const previewUrl = usePreviewAddress(model, record.values)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const duplicate = useDuplicate(model, record, onNavigate)

  const isCreate = recordId === undefined
  // Page mode needs a saved record and a preview link to it.
  const offered = { galley: galleyOffered(record.fields.mainFields), page: !isCreate && previewUrl !== "" }
  const [surface, setSurface] = useEditSurface(offered)
  const missing = record.notFound && recordId !== undefined
  // Galley takes the whole window: Studio's menus and page chrome go while it shows. A not-found
  // page has no top bar of its own, so it keeps them.
  useImmersive(!missing)
  const shownSurface: GalleySurface = surface === "page" ? { kind: "page", previewUrl } : { kind: surface }

  if (record.loading) {
    return <div className="st-edit-view st-edit-loading">Loading...</div>
  }
  if (record.notFound && recordId !== undefined) {
    return <PageError>{model.label} &quot;{idLabel(model, recordId)}&quot; not found</PageError>
  }

  const { currentLocale, defaultLocale } = record.form
  const { canWrite, deletable } = record.fields
  const viewSwitch = offered.galley && <ModeSwitch switcher={{ label: "Editing view", items: surfaceChoices(offered) }} value={surface} onChange={setSurface} />
  const extras: GalleyRecordExtras = {
    ...(previewUrl !== "" && { previewAction: <Button onClick={() => { setPreviewOpen(true) }}>Live preview</Button> }),
    metaFields: record.fields.metaFields,
    ...(!isCreate && canWrite && {
      onDuplicate: () => { void duplicate() },
      ...(deletable && { onDelete: () => { setConfirmingDelete(true) } }),
    }),
  }
  const galleyBar: GalleyBar = {
    views: viewSwitch,
    publishChanges: <PublishChangesButton />,
    ...(canWrite && { onSave: record.save }),
    ...(!isCreate && canWrite && {
      autoSave: <AutoSaveControl choice={{ on: autoSave, set: setAutoSave }} live={model.versions?.drafts !== true} undo={record.undo} />,
    }),
    saving: record.saving,
    savedAt: record.savedNoticeAt,
  }
  // Publishing lives in the top bar and the sidebar. On a model with drafts the form's save reads
  // "Save draft", so it is there on a new record too: the first save or publish creates the record.
  const publishing = previewUrl === ""
    ? record.publishing
    : { ...record.publishing, record: { ...record.publishing.record, previewUrl } }
  // With auto save on and nothing holding it back, leaving saves, so nothing is asked about.
  const unsaved = record.leaveAsks || (isCreate && draft !== undefined)
  return (
    <div className="st-edit-view flex min-h-0 flex-1 flex-col">
      <RecordPrompts
        record={record}
        deleting={{ asked: confirmingDelete, close: () => { setConfirmingDelete(false) }, gone: () => { onNavigate(`/models/${model.name}`) } }}
      />

      <PatternModelContext.Provider value={model.name}>
       <InspectorScope resetKey={`${recordId ?? ""}|${currentLocale}|${surface}`}>
        <StudioGalleyView
          subject={modelSubject(model)}
          form={record.form}
          bar={galleyBar}
          notices={<RecordNotices model={model} record={record} />}
          sidebar={extras}
          publishing={publishing}
          surface={shownSurface}
          editing={{ kind: "record", recordId, unsaved }}
          {...(recordId !== undefined && { records: { model, recordId, dirty: record.leaveAsks, onLeave: record.forget } })}
        />
       </InspectorScope>
      </PatternModelContext.Provider>

      {/*
        The preview is a slide-over rather than a second column. It costs the form half its width
        whenever a project configures one, and most of editing is not previewing, so it is opened
        when wanted and out of the way otherwise. Mounted only while open so the iframe is not
        loading a page nobody is looking at.
      */}
      {previewUrl !== "" && previewOpen && (
        <SlidePanel
          open={previewOpen}
          onClose={() => { setPreviewOpen(false) }}
          title={`Preview: ${model.label}`}
        >
          <LivePreviewPane
            previewUrl={previewUrl}
            values={record.values}
            model={model}
            locale={{ locale: currentLocale, defaultLocale }}
            awaitingFirstSave={isCreate}
          />
        </SlidePanel>
      )}
    </div>
  )
}

/**
 * Where this record renders, or "" when the project named no address for it. Computed once and
 * shared: the pane and the share control must agree, and the pane must not mount without one.
 * `<iframe src="">` resolves against the document's own base, which is Studio, so an entry naming
 * neither a url nor a pattern booted a second copy of Studio inside the edit form.
 */
function usePreviewAddress(model: ModelConfig, values: Record<string, unknown>): string {
  const client = useAdminClient()
  const config = useAdminConfig()
  const { currentLocale, defaultLocale } = useLocale()
  const livePreview = config.livePreview?.[model.name]
  if (livePreview === undefined) return ""
  return previewUrlFor(livePreview, values, {
    origin: appOrigin(client.url),
    locale: currentLocale,
    defaultLocale,
    localePrefix: config.livePreviewLocalePrefix,
  })
}

/** A copy of the record open, opened as itself, or as a create form where it could not be saved. */
function useDuplicate(model: ModelConfig, record: RecordEditorState, onNavigate: EditViewProps["onNavigate"]): () => Promise<void> {
  const client = useAdminClient()
  return async () => {
    try {
      // A copy of a record with drafts is a new draft too: the form holds the draft's values, and
      // inserting them as the live row put unpublished content live.
      const outcome = await duplicateRecord(client, model, record.values)
      if (outcome.kind === "created") onNavigate(recordHref(model, outcome.id))
      else if (outcome.kind === "needsInput") onNavigate(`/models/${model.name}/create`, outcome.draft)
      else {
        record.refusal.setError(outcome.message)
        record.refusal.setDetails(outcome.details ?? null)
      }
    } catch (err) {
      record.refusal.setError(err instanceof Error ? err.message : "Failed to duplicate")
    }
  }
}

/** What is said above the form: the hook note, a refused save, and what auto save is waiting on. */
function RecordNotices({ model, record }: { model: ModelConfig; record: RecordEditorState }): React.ReactElement {
  const { error, details } = record.refusal
  return (
    <>
      {model.hasHooks && (
        <div className="st-hook-indicator">
          This {model.label.toLowerCase()} has custom logic that runs on save.
        </div>
      )}
      {error && <ErrorBanner message={error} details={details} />}
      <AutoSaveNotes waiting={record.autosave.waiting} restored={record.restored} />
    </>
  )
}
