import React from "react"
import { MemoryRouter } from "react-router-dom"
import { InspectorScope } from "../src/components/InspectorScope.js"
import { GalleyView } from "../src/views/GalleyView.js"
import type { GalleyPageProps } from "../src/views/GalleyPage.js"

/** Galley in Page mode, as the edit view lays it out: the site's page and the sidebar beside it, sharing one block inspector. */
export function PageWithSidebar({ previewUrl, model, canWrite, form }: GalleyPageProps): React.ReactElement {
  const bar = { views: null, saving: false, savedAt: null, ...(canWrite && { onSave: () => undefined }) }
  return (
    <MemoryRouter>
      <InspectorScope resetKey="test">
        <GalleyView subject={{ name: model.name, label: "Page" }} form={form} bar={bar} sidebar={{ metaFields: [] }} publishing={null} surface={{ kind: "page", previewUrl }} editing={{ kind: "record", unsaved: false }} />
      </InspectorScope>
    </MemoryRouter>
  )
}
