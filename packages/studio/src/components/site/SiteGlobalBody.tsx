import React, { useEffect, useLayoutEffect } from "react"
import type { GlobalConfig } from "../../config.js"
import { useGlobalForm, type GlobalFormState } from "../../hooks/useGlobalForm.js"
import type { SitePanelState, SiteTarget } from "../../hooks/useSiteEditing.js"
import { AutoSaveNotes } from "../AutoSaveControl.js"
import { useShowsProjectRows } from "../ElevatedModeBanner.js"
import { ErrorBanner } from "../ErrorBanner.js"
import { GalleySidebar } from "../GalleySidebar.js"
import { InspectorScope } from "../InspectorScope.js"
import { Button } from "../ui.js"
import { SitePageLink, useShowField } from "./SitePageLink.js"
import { OpenFullButton, saveWords, SitePanelHead, SitePanelMessage } from "./SitePanelHead.js"

interface BodyProps {
  panel: SitePanelState
  target: SiteTarget
  global: GlobalConfig
  close: () => void
}

function useSiteGlobal({ panel, target, global }: BodyProps): GlobalFormState {
  const record = useGlobalForm(global, { autoSave: true, onWritten: (change) => { panel.written(target, change) } })
  useLayoutEffect(() => {
    panel.handle.current = {
      // Before its first save there is no row to save into by itself, so leaving then asks.
      leave: () => (record.exists ? record.autosave.flush() : Promise.resolve(!record.unsaved)),
      forget: record.forget,
    }
  })
  return record
}

/** A global in the panel: the same sidebar, with no publishing, adding or deleting. */
export function SiteGlobalBody(props: BodyProps): React.ReactElement {
  const { panel, global, close } = props
  useShowsProjectRows()
  const record = useSiteGlobal(props)
  useEffect(() => { panel.titled(global.label) }, [global.label])

  if (record.loading) return <SitePanelMessage heading={global.label} close={close}>Loading...</SitePanelMessage>
  return (
    <>
      <GlobalHead {...props} record={record} />
      <div className="px-4 pt-2 empty:hidden">
        {record.problems.error !== null && <ErrorBanner message={record.problems.error} details={record.problems.details} />}
        <AutoSaveNotes waiting={record.autosave.waiting} restored={record.restored} />
      </div>
      <GlobalFields {...props} record={record} />
    </>
  )
}

function GlobalHead({ panel, global, close, record }: BodyProps & { record: GlobalFormState }): React.ReactElement {
  const { autosave, undo, saving, savedAt, problems, exists, canWrite } = record
  const words = saveWords({ saving, unsaved: autosave.unsaved, waiting: autosave.waiting, refused: problems.error !== null, saved: savedAt !== null, live: panel.live })
  return (
    <SitePanelHead heading={global.label} close={close} state={words}>
      {undo !== null && <Button size="sm" onClick={undo}>Undo</Button>}
      {!exists && canWrite && <Button variant="primary" size="sm" disabled={saving} onClick={record.save}>Save</Button>}
      <OpenFullButton open={() => { panel.openPath(`/models/globals/${global.name}`) }} />
    </SitePanelHead>
  )
}

function GlobalFields({ panel, target, global, record }: BodyProps & { record: GlobalFormState }): React.ReactElement {
  const { form, metaFields, canWrite } = record
  const within = useShowField(panel.wanted)
  return (
    <InspectorScope resetKey={`${target.seq}|${form.currentLocale}`}>
      <div ref={within}>
        <GalleySidebar
          model={global.name}
          form={form}
          fields={{ beside: form.fields, column: [] }}
          metaFields={metaFields}
          publishing={null}
          canCopy={canWrite}
        />
      </div>
      {panel.frame.previewUrl !== "" && <SitePageLink panel={panel} target={target} form={form} canWrite={canWrite} />}
    </InspectorScope>
  )
}
