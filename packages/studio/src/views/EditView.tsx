import React, { useState, useEffect, useCallback, useMemo, useRef } from "react"
import { Header } from "../components/Header.js"
import { EditFormLayout } from "../components/EditFormLayout.js"
import { useAdminClient } from "../hooks/useAdminClient.js"
import { useLocale } from "../hooks/useLocale.js"
import { LivePreviewPane } from "../components/LivePreviewPane.js"
import { PublishBar } from "../components/PublishBar.js"
import { SlidePanel } from "../components/SlidePanel.js"
import { Button, DestructiveAnswers, Dialog, PageError, Select, Tabs } from "../components/ui.js"
import { GalleyView, type GalleyBar } from "./GalleyView.js"
import { CanvasRecordFields, CanvasView, type CanvasForm } from "./CanvasView.js"
import { InspectorScope } from "../components/InspectorScope.js"
import { PatternModelContext } from "../hooks/usePatterns.js"
import { useEditViewMode, type EditViewMode, type EditViewsOffered } from "../hooks/useEditViewMode.js"
import { blocksFieldsOf } from "../lib/canvas-actions.js"
import { galleyOffered } from "../lib/galley-fields.js"
import { useImmersive } from "../hooks/useImmersive.js"
import type { EditFormSidebarProps } from "../components/EditFormSidebar.js"
import { previewUrlFor } from "../lib/preview-url.js"
import { recordTitleColumn } from "../lib/record-title.js"
import { appOrigin } from "../lib/membership-url.js"
import type { FieldConfig, ModelConfig } from "../config.js"
import { useAdminConfig } from "../hooks/useAdminConfig.js"
import { keyIsEntered, readOnlyUnless, splitEditFields } from "../lib/edit-field-layout.js"
import { idLabel, keyFields, recordHref, whereRecord } from "../lib/record-key.js"
import { withLinkValues } from "../lib/relation-link.js"
import { useContentWriteOffered } from "../hooks/useContentWriteOffered.js"
import { applyFieldAccess, applyStudioKeeps, lockedColumns, possiblyWithheldColumns, studioKeptColumns, withPossiblyWithheld } from "../lib/field-access-layout.js"
import { useMaskableColumns } from "../hooks/useMaskableColumns.js"
import { isOperationOffered, useStudioFieldAccess } from "../hooks/useStudioFieldAccess.js"
import { useRecordAccess } from "../hooks/useRecordAccess.js"
import { useStudioCapability } from "../hooks/useStudioCapability.js"
import { getLocalizedFieldValue } from "../lib/localized-field.js"
import { localTimestamp } from "../lib/local-datetime.js"
import { useRecordPersist } from "../hooks/useRecordPersist.js"
import { useBooleanStartValues } from "../hooks/useBooleanStartValues.js"
import { useShowsProjectRows } from "../components/ElevatedModeBanner.js"
import { fetchRecordForEditing } from "../lib/publishing.js"
import { duplicateRecord, type RecordDraft } from "../lib/duplicate-record.js"
import { reportLinkFailures, reportRefusal } from "../lib/write-error.js"
import { linkValuesOf } from "../lib/junction-links.js"
import { useJunctionLinks } from "../hooks/useJunctionLinks.js"
import { sameValue } from "../lib/changedFields.js"
import { CopyDefaultLocale } from "../components/CopyDefaultLocale.js"
import { useRefusal } from "../hooks/useRefusal.js"
import { emptyRequiredFields } from "../lib/incomplete-draft.js"
import { ErrorBanner } from "../components/ErrorBanner.js"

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

  const client = useAdminClient()
  const config = useAdminConfig()
  const keyColumns = useMemo(() => keyFields(model), [model.primaryKey, model.primaryKeyColumns])
  const { currentLocale, defaultLocale } = useLocale()
  const [values, setValues] = useState<Record<string, unknown>>(draft?.values ?? {})
  // The record as last loaded or saved: a save sends what differs from it.
  const [baseline, setBaseline] = useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(!!recordId)
  // The id names no record (no row has it, or it is not an id at all): a not-found page, not a form.
  const [notFound, setNotFound] = useState(false)
  // Field errors are keyed by column. Both sources land there: a bound or constraint Studio checked
  // itself, and the server's refusal, which names the column it refused where it can.
  const refusal = useRefusal(draft?.fieldErrors ?? {})
  const { error, setError, fieldErrors } = refusal
  const [previewOpen, setPreviewOpen] = useState(false)
  // Bumped on every successful save, so the publish bar re-reads the history it summarises. A
  // saved draft changes what that bar should say, and nothing else tells it.
  const [savedAt, setSavedAt] = useState(0)
  // When a save from this form last landed. Apart from savedAt, which every act on the record bumps,
  // so publishing does not say Saved.
  const [savedNoticeAt, setSavedNoticeAt] = useState<number | null>(null)
  // The form holds edits nobody has saved. State rather than a ref: the publish panel says
  // "Changed" and offers to publish them.
  const [dirty, setDirty] = useState(false)
  // A draft was saved here and nothing has published or discarded it since. The panel trusts this
  // over its history read, which a Studio role may not be able to read its own save back from.
  const [draftSaved, setDraftSaved] = useState(false)
  // Bumped when an act changed the record's values under the form (Discard changes), so it re-reads
  // them without the loading screen a first open shows.
  const [formNonce, setFormNonce] = useState(0)
  const quietReload = useRef(false)
  const createTimestampDefaultsApplied = useRef(false)

  const isCreate = recordId === undefined
  // A create whose links failed to save opens its record with them in the draft, still to be saved.
  const { load: loadLinks, opened: openedWith, write: writeLinks } = useJunctionLinks(model, isCreate ? undefined : draft, refusal)
  useBooleanStartValues(model, isCreate, setValues)
  const fieldAccess = useStudioFieldAccess()
  const capability = useStudioCapability()
  // A viewer reads records: every input read only, and nothing that writes is offered.
  const canWrite = useContentWriteOffered()
  // What this record lets the caller do where the table-level verdict is `row`: delete it, and read
  // or write each column whose field rule reads the row.
  const recordAccess = useRecordAccess(model, recordId, fieldAccess)
  // With no field access answer, the columns a response says may be masked: a null in one may be a
  // withheld value, so it is neither shown as an empty input nor saved.
  const maskable = useMaskableColumns(model.tableName, fieldAccess.unavailable === true && !isCreate)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  // The required fields a draft being saved leaves empty, while the editor is asked about them.
  const [incomplete, setIncomplete] = useState<FieldConfig[] | null>(null)

  useEffect(() => {
    if (recordId !== undefined) {
      createTimestampDefaultsApplied.current = false
      return
    }
    if (createTimestampDefaultsApplied.current) return
    createTimestampDefaultsApplied.current = true
    setValues((prev) => {
      let next = prev
      for (const f of model.fields) {
        if (f.hidden || f.readOnly || keyColumns.includes(f.name)) continue
        const already = prev[f.name]
        if (already !== undefined && already !== null) continue
        if (
          (f.widget === "datetime" || f.widget === "date") &&
          f.options?.["studioTimestampDefault"] === "now"
        ) {
          if (next === prev) next = { ...prev }
          // With the offset, as the date-time widget saves: a column without a zone keeps the
          // editor's wall time rather than UTC's.
          next[f.name] = localTimestamp(new Date())
        }
      }
      return next
    })
  }, [recordId, model.fields, keyColumns])

  useEffect(() => {
    if (!recordId) return
    if (!quietReload.current) setLoading(true)
    quietReload.current = false
    void (async () => {
      try {
        // The pending draft when the model has one, because that is what an editor is editing.
        // The live row is what the world sees, and opening it would show the author their own
        // unsaved-to-the-world content replaced by what they last published.
        // The links are read alongside the record: neither waits for the other.
        const [loaded, links] = await Promise.all([fetchRecordForEditing(client, model, recordId), loadLinks(recordId)])
        setNotFound(loaded.notFound)
        if (loaded.notFound) return
        if (loaded.error !== null) {
          setError(loaded.error)
        } else if (loaded.values !== null) {
          const opened = { ...withLinkValues(model, loaded.values), ...links.linked }
          const shown = openedWith(opened)
          setValues(shown)
          setBaseline(opened)
          setDirty(!sameValue(opened, shown))
          reportLinkFailures(refusal, links.failures)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load record")
      } finally {
        setLoading(false)
      }
    })()
  }, [client, loadLinks, openedWith, model, recordId, formNonce])

  // The columns the database's Studio guard keeps are never sent from Studio, on create or update.
  const studioKept = useMemo(() => studioKeptColumns(model, capability.mode), [model, capability.mode])
  const accessLocked = isCreate
    ? []
    : [...lockedColumns(fieldAccess, model.tableName, recordAccess.fields), ...possiblyWithheldColumns(maskable, values)]
  const locked = [...accessLocked, ...studioKept]
  const { saving, persist } = useRecordPersist(model, recordId, values, refusal, locked, baseline)

  const handleChange = useCallback((fieldName: string, value: unknown) => {
    setDirty(true)
    setValues((prev) => ({ ...prev, [fieldName]: value }))
  }, [])

  /**
   * After a write reached the record: a new one opens as itself, an existing one re-reads what
   * summarises it, and the form re-reads its values when the act changed them under it.
   */
  const onChanged = (id: string, reloadForm: boolean): void => {
    if (isCreate) {
      onNavigate(recordHref(model, id))
      return
    }
    setSavedAt(Date.now())
    setDraftSaved(false)
    if (!reloadForm) return
    quietReload.current = true
    setFormNonce((n) => n + 1)
  }

  /**
   * The links the form holds, written once the record is saved. A write that fails leaves the form
   * dirty for that field, its baseline at what the junction holds, so the next save sends the rest.
   * Answers whether every link was written.
   */
  const saveLinkChanges = async (id: string, sent: Record<string, unknown>): Promise<boolean> => {
    const { linked, failures, report } = await writeLinks(id, { values: sent, baseline, creating: isCreate })
    setBaseline({ ...sent, ...linked })
    setDirty(failures.length > 0)
    if (report === null) return true
    // A new record exists now: leave for its own page, carrying the links still to save.
    if (isCreate) onNavigate(recordHref(model, id), { values: linkValuesOf(model, sent), fieldErrors: report.fieldErrors })
    else setSavedAt(Date.now())
    return false
  }

  const persistAndMark = async (): Promise<string | null> => {
    const sent = values
    const id = await persist()
    if (id === null) return null
    return (await saveLinkChanges(id, sent)) ? id : null
  }

  const saveNow = async () => {
    setSavedNoticeAt(null)
    const id = await persistAndMark()
    if (id === null) return
    onChanged(id, false)
    setDraftSaved(true)
    setSavedNoticeAt(Date.now())
  }

  // A draft may leave a required field empty, but it cannot be published until it is filled, so
  // the editor is asked before such a draft is saved. Without drafts the database refuses the save.
  const handleSave = async () => {
    const missing = model.versions?.drafts === true ? emptyRequiredFields(model, values) : []
    if (missing.length > 0) setIncomplete(missing)
    else await saveNow()
  }

  // Asked first, in the same words as Unpublish. A refused delete reports its error and stays on
  // the record: the client resolves a refusal rather than throwing it, so leaving for the list on
  // any answer read as a delete that had worked.
  const handleDelete = async () => {
    if (!recordId) return
    try {
      const { error: refused } = await whereRecord(client.from(model.tableName).delete(), model, recordId)
      if (refused) reportRefusal(refusal, refused, model.fields, values)
      else onNavigate(`/models/${model.name}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete")
    }
  }

  const handleDuplicate = async () => {
    if (!recordId) return
    try {
      // A copy of a record with drafts is a new draft too: the form holds the draft's values, and
      // inserting them as the live row put unpublished content live.
      const outcome = await duplicateRecord(client, model, values)
      if (outcome.kind === "created") onNavigate(recordHref(model, outcome.id))
      else if (outcome.kind === "needsInput") onNavigate(`/models/${model.name}/create`, outcome.draft)
      else setError(outcome.message)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to duplicate")
    }
  }

  const keyEntered = keyIsEntered(model)
  // Per-column access, applied to the field lists rather than inside the widgets: a column this
  // record withholds shows the padlock, one the caller cannot write on it becomes a disabled input,
  // and one no caller can supply is left out of a create form instead of rendered as an input
  // nobody can satisfy.
  const { accessibleMainFields, accessibleMetaFields } = useMemo(() => {
    const accessible = (fields: FieldConfig[]): FieldConfig[] => {
      const accessed = applyFieldAccess(fields, fieldAccess, model.tableName, isCreate, recordAccess.fields)
      return readOnlyUnless(canWrite, withPossiblyWithheld(applyStudioKeeps(accessed, studioKept), maskable, values))
    }
    const { mainFields, metaFields } = splitEditFields(model.fields, {
      keyColumns,
      isCreate,
      keyEntered,
      timestamps: model.timestamps,
    })
    return { accessibleMainFields: accessible(mainFields), accessibleMetaFields: accessible(metaFields) }
  }, [model, keyColumns, isCreate, keyEntered, canWrite, fieldAccess, recordAccess.fields, studioKept, maskable, values])

  const livePreviewConfig = config.livePreview?.[model.name]
  // Where this record renders, or "" when the project named no address for it. Computed once and
  // shared: the pane and the share control must agree, and the pane must not mount without one.
  // `<iframe src="">` resolves against the document's own base, which is Studio, so an entry naming
  // neither a url nor a pattern booted a second copy of Studio inside the edit form.
  const previewUrl =
    livePreviewConfig === undefined
      ? ""
      : previewUrlFor(livePreviewConfig, values, {
          origin: appOrigin(client.url),
          locale: currentLocale,
          defaultLocale,
          localePrefix: config.livePreviewLocalePrefix,
        })

  // The canvas is a view of this same form, so it needs a saved record, a page to show and a blocks field to edit on it.
  const canvasAvailable = !isCreate && previewUrl !== "" && blocksFieldsOf(accessibleMainFields).length > 0
  const galleyAvailable = galleyOffered(accessibleMainFields)
  const [viewMode, setViewMode] = useEditViewMode({ galley: galleyAvailable, canvas: canvasAvailable })
  const galley = viewMode === "galley"
  // Galley takes the whole window: Studio's menus and page chrome go while it shows.
  useImmersive(galley)
  // The canvas carries its own copy action in its side panel.
  const copyOffered = canWrite && viewMode !== "canvas"

  if (loading) {
    return <div className="st-edit-view st-edit-loading">Loading...</div>
  }
  if (notFound && recordId !== undefined) {
    return <PageError>{model.label} &quot;{idLabel(model, recordId)}&quot; not found</PageError>
  }

  // Publishing lives in the sidebar beside the record's other metadata rather than as a banner
  // above the form. On a model with drafts it holds the form's save as "Save draft", so it is
  // there on a new record too: the first save or publish creates the record.
  //
  // Named once because two things read it. The preview pane has to explain the publish controls'
  // absence, and when the two asked the question separately the pane embedded a preview page whose
  // advice was to use a control that was not on the screen.
  const awaitingFirstSave = isCreate || recordId === undefined
  const title = recordTitle(model, values, currentLocale, defaultLocale)
  const publishing =
    canWrite && model.versions?.drafts === true && capability.seesDrafts ? (
      <PublishBar
        record={{
          model,
          recordId,
          title,
          ...(previewUrl !== "" && { previewUrl }),
        }}
        editor={{ dirty, saving, savedAt, savedNoticeAt, draftSaved, onSave: () => { void handleSave() }, persist: persistAndMark, onChanged }}
        seesDrafts={capability.seesDrafts}
        onNavigate={onNavigate}
      />
    ) : undefined
  const canvasForm: CanvasForm = {
    fields: accessibleMainFields,
    values,
    onChange: handleChange,
    keyColumns,
    currentLocale,
    defaultLocale,
    recordSyncKey: recordId ?? "__create__",
    slugFollowSource: false,
    ...(Object.keys(fieldErrors).length > 0 && { fieldErrors }),
    draftLinks: model.versions?.drafts === true,
  }
  const switchOffered = galleyAvailable || canvasAvailable
  const copyDefault = copyOffered && (
    <CopyDefaultLocale what="this record" target={{ fields: accessibleMainFields, data: values, onChange: handleChange }} size="md" />
  )
  const viewSwitch = switchOffered && <ViewSwitch mode={viewMode} offered={{ galley: galleyAvailable, canvas: canvasAvailable }} onChange={setViewMode} />
  const notices = (
    <>
      {model.hasHooks && (
        <div className="st-hook-indicator">
          This {model.label.toLowerCase()} has custom logic that runs on save.
        </div>
      )}
      {error && <ErrorBanner message={error} details={refusal.details} />}
    </>
  )
  const sidebarProps: Omit<EditFormSidebarProps, "recordFields"> = {
    ...(publishing !== undefined && { publishing }),
    ...(livePreviewConfig !== undefined && previewUrl !== "" && { previewAction: <Button onClick={() => { setPreviewOpen(true) }}>Live preview</Button> }),
    metaFields: accessibleMetaFields,
    values,
    onChange: handleChange,
    keyColumns,
    currentLocale,
    defaultLocale,
    recordSyncKey: recordId ?? "__create__",
    saving,
    savedAt: savedNoticeAt,
    isCreate,
    ...(!isCreate && canWrite && {
      onDuplicate: () => { void handleDuplicate() },
      ...(isOperationOffered(fieldAccess, model.tableName, "delete") && recordAccess.deletable !== false && {
        onDelete: () => { setConfirmingDelete(true) },
      }),
    }),
  }
  const galleyBar: GalleyBar = {
    views: <div className="flex items-center gap-2">{viewSwitch}{copyDefault}</div>,
    ...(canWrite && { onSave: () => { void handleSave() } }),
    saving,
    savedAt: savedNoticeAt,
    drafts: publishing !== undefined,
  }
  return (
    <div className={galley ? "st-edit-view flex min-h-0 flex-1 flex-col" : "st-edit-view"}>
      {!galley && (
        <Header
          title={isCreate ? `Create ${model.label}` : `Edit ${model.label}`}
          {...((switchOffered || copyOffered) && { actions: <>{copyDefault}{viewSwitch}</> })}
        />
      )}

      {!galley && notices}

      {incomplete !== null && (
        <IncompleteDraftQuestion fields={incomplete} act={() => { void saveNow() }} onClose={() => { setIncomplete(null) }} />
      )}

      {confirmingDelete && (
        <DeleteQuestion title={title} act={() => { void handleDelete() }} onClose={() => { setConfirmingDelete(false) }} />
      )}

      <PatternModelContext.Provider value={model.name}>
       <InspectorScope resetKey={`${recordId ?? ""}|${currentLocale}|${viewMode}`}>
        {galley ? (
          <GalleyView
            model={model}
            form={{ ...canvasForm, fields: accessibleMainFields, slugFollowSource: isCreate, keyEditable: isCreate && keyEntered }}
            bar={galleyBar}
            notices={notices}
            sidebar={sidebarProps}
          />
        ) : (
        <EditFormLayout
          {...(publishing !== undefined && { publishing })}
          mainFields={accessibleMainFields}
          metaFields={accessibleMetaFields}
          values={values}
          onChange={handleChange}
          keyColumns={keyColumns}
          currentLocale={currentLocale}
          defaultLocale={defaultLocale}
          recordSyncKey={recordId ?? "__create__"}
          slugFollowSource={recordId === undefined}
          saving={saving}
          savedAt={savedNoticeAt}
          {...(canWrite && { onSave: () => { void handleSave() } })}
          isCreate={isCreate}
          keyEntered={keyEntered}
          {...(Object.keys(fieldErrors).length > 0 && { fieldErrors })}
          draftLinks={model.versions?.drafts === true}
          {...(!isCreate && canWrite && {
            onDuplicate: () => { void handleDuplicate() },
            // Two layers: the table-level verdict withdraws the control where it is settled, and
            // the per-record affordance answers where it is not.
            ...(isOperationOffered(fieldAccess, model.tableName, "delete") &&
              recordAccess.deletable !== false && {
                onDelete: () => { setConfirmingDelete(true) },
              }),
          })}
          {...(viewMode === "canvas" && {
            canvas: <CanvasView previewUrl={previewUrl} model={model} canWrite={canWrite} form={canvasForm} />,
            recordFields: <CanvasRecordFields form={canvasForm} canWrite={canWrite} />,
          })}
          previewAction={viewMode !== "canvas" ? sidebarProps.previewAction : undefined}
        />
        )}
       </InspectorScope>
      </PatternModelContext.Provider>

      {/*
        The preview is a slide-over rather than a second column. It costs the form half its width
        whenever a project configures one, and most of editing is not previewing, so it is opened
        when wanted and out of the way otherwise. Mounted only while open so the iframe is not
        loading a page nobody is looking at.
      */}
      {livePreviewConfig !== undefined && previewUrl !== "" && previewOpen && (
        <SlidePanel
          open={previewOpen}
          onClose={() => { setPreviewOpen(false) }}
          title={`Preview: ${model.label}`}
        >
          <LivePreviewPane
            previewUrl={previewUrl}
            values={values}
            model={model}
            locale={{ locale: currentLocale, defaultLocale }}
            awaitingFirstSave={awaitingFirstSave}
          />
        </SlidePanel>
      )}
    </div>
  )
}

/** Galley, Form and Canvas: the ways to edit a record, each shown when the record offers it. */
function ViewSwitch({ mode, offered, onChange }: { mode: EditViewMode; offered: EditViewsOffered; onChange: (mode: EditViewMode) => void }): React.ReactElement {
  const all: Array<{ id: EditViewMode; label: string }> = [{ id: "galley", label: "Galley" }, { id: "form", label: "Form" }, { id: "canvas", label: "Canvas" }]
  const items = all.filter(({ id }) => id === "form" || offered[id])
  const pick = (value: string): void => {
    const picked = items.find(({ id }) => id === value)
    if (picked !== undefined) onChange(picked.id)
  }
  return (
    <>
      <div className="hidden md:block">
        <Tabs tabs={{ label: "Editing view", look: "pill", size: "xs", items }} value={mode} onChange={onChange} />
      </div>
      <Select aria-label="Editing view" className="px-2 py-1 text-xs md:hidden" value={mode} onChange={(e) => { pick(e.target.value) }}>
        {items.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </Select>
    </>
  )
}

/** The question Delete asks, naming the record as Unpublish does. */
function DeleteQuestion({ title, act, onClose }: { title: string; act: () => void; onClose: () => void }): React.ReactElement {
  return (
    <Dialog role="alertdialog" title={`Delete "${title}"?`} actions={<DestructiveAnswers label="Delete" act={act} onClose={onClose} />}>
      <p>It is deleted for good. This cannot be undone.</p>
    </Dialog>
  )
}

/** The question Save draft asks when the draft leaves required fields empty, naming them. */
function IncompleteDraftQuestion({ fields, act, onClose }: { fields: FieldConfig[]; act: () => void; onClose: () => void }): React.ReactElement {
  const names = fields.map((f) => f.label).join(", ")
  const one = fields.length === 1
  return (
    <Dialog title="Save an incomplete draft?" actions={<DestructiveAnswers label="Save incomplete draft" act={act} onClose={onClose} />}>
      <p>{one ? `${names} is required and empty.` : `These required fields are empty: ${names}.`}</p>
      <p>The draft saves, but it cannot be published until {one ? "it is" : "they are"} filled in.</p>
    </Dialog>
  )
}

/** What the record is called: its first list column's value, or the model's name for it. */
function recordTitle(
  model: ModelConfig,
  values: Record<string, unknown>,
  currentLocale: string,
  defaultLocale: string,
): string {
  const column = recordTitleColumn(model)
  const field = model.fields.find((f) => f.name === column)
  if (column === undefined || field === undefined) return `this ${model.label.toLowerCase()}`
  const value = getLocalizedFieldValue(values[column], field.localized, currentLocale, defaultLocale)
  return typeof value === "string" && value.trim() !== "" ? value : `this ${model.label.toLowerCase()}`
}