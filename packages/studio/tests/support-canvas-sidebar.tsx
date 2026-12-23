import React from "react"
import { EditFormSidebar } from "../src/components/EditFormSidebar.js"
import { InspectorScope } from "../src/components/InspectorScope.js"
import { CanvasRecordFields, CanvasView, type CanvasViewProps } from "../src/views/CanvasView.js"

/**
 * The canvas as the edit view lays it out: the page in the main column and the record sidebar
 * beside it, sharing one block inspector, with the record's own fields on the sidebar's Record tab.
 */
export function CanvasWithSidebar(props: CanvasViewProps): React.ReactElement {
  const { form, canWrite } = props
  return (
    <InspectorScope resetKey="test">
      <CanvasView {...props} />
      <EditFormSidebar
        recordFields={<CanvasRecordFields form={form} canWrite={canWrite} />}
        metaFields={[]}
        values={form.values}
        onChange={form.onChange}
        keyColumns={form.keyColumns}
        currentLocale={form.currentLocale}
        defaultLocale={form.defaultLocale}
        recordSyncKey={form.recordSyncKey}
        saving={false}
      />
    </InspectorScope>
  )
}
