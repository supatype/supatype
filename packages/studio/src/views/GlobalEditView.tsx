import React from "react"
import { InspectorScope } from "../components/InspectorScope.js"
import type { GlobalConfig } from "../config.js"
import { AutoSaveControl, AutoSaveNotes } from "../components/AutoSaveControl.js"
import { useShowsProjectRows } from "../components/ElevatedModeBanner.js"
import { ErrorBanner } from "../components/ErrorBanner.js"
import { PublishChangesButton } from "../components/PublishChangesButton.js"
import { useAutoSavePreference } from "../hooks/useAutoSavePreference.js"
import { useGlobalForm } from "../hooks/useGlobalForm.js"
import { useImmersive } from "../hooks/useImmersive.js"
import { globalSubject } from "../lib/galley-subject.js"
import { GalleyView, type GalleyBar } from "./GalleyView.js"

interface GlobalEditViewProps {
  global: GlobalConfig
}

export function GlobalEditView({ global: globalConfig }: GlobalEditViewProps): React.ReactElement {
  // Rows here are read with the service role, so the elevated-access notice applies
  // to this view. See `useShowsProjectRows`.
  useShowsProjectRows()
  // Galley takes the whole window, as it does for a model's record.
  useImmersive(true)

  const [autoSave, setAutoSave] = useAutoSavePreference()
  const record = useGlobalForm(globalConfig, { autoSave })
  const { form, problems } = record

  if (record.loading) return <div className="st-global-edit st-edit-loading">Loading...</div>

  // A global has no drafts and nothing to switch between: the bar holds Save, and auto save once
  // there is a row for it to save.
  const bar: GalleyBar = {
    views: null,
    publishChanges: <PublishChangesButton />,
    saving: record.saving,
    savedAt: record.savedAt,
    ...(record.canWrite && { onSave: record.save }),
    ...(record.canWrite && record.exists && {
      autoSave: <AutoSaveControl choice={{ on: autoSave, set: setAutoSave }} live undo={record.undo} />,
    }),
  }
  return (
    <div className="st-global-edit flex min-h-0 flex-1 flex-col">
      <InspectorScope resetKey={`global|${form.currentLocale}`}>
        <GalleyView
          subject={globalSubject(globalConfig)}
          form={form}
          bar={bar}
          notices={
            <>
              {problems.error && <ErrorBanner message={problems.error} details={problems.details} />}
              <AutoSaveNotes waiting={record.autosave.waiting} restored={record.restored} />
            </>
          }
          sidebar={{ metaFields: record.metaFields }}
          publishing={null}
          surface={{ kind: "form" }}
          editing={{ kind: "global", unsaved: record.leaveAsks }}
        />
      </InspectorScope>
    </div>
  )
}
