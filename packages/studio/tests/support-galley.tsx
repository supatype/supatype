import React from "react"
import { MemoryRouter } from "react-router-dom"
import type { Publishing, PublishingInput } from "../src/components/PublishBar.js"
import { InspectorScope } from "../src/components/InspectorScope.js"
import { LocaleContext, type LocaleState } from "../src/hooks/useLocale.js"
import type { RecordForm } from "../src/components/record-form.js"
import { GalleyView, StudioGalleyView, type GalleyViewProps } from "../src/views/GalleyView.js"
import { testModel } from "./support.js"

/** Galley in form kind with no fields, for the suites about what surrounds them: each gives the parts it reads. */

export const EMPTY_FORM: RecordForm = {
  fields: [],
  values: {},
  onChange: () => undefined,
  keyColumns: ["id"],
  currentLocale: "en",
  defaultLocale: "en",
  recordSyncKey: "r1",
  slugFollowSource: false,
}

/** One language, for the sidebar's language row, which has nothing to offer then. */
export const ENGLISH: LocaleState = { currentLocale: "en", defaultLocale: "en", locales: [{ code: "en", label: "English" }], setLocale: () => undefined }

export type GalleyParts = Partial<GalleyViewProps>

const PLAIN: GalleyViewProps = {
  subject: { name: "Post", label: "Post" },
  form: EMPTY_FORM,
  bar: { views: null, onSave: () => undefined, saving: false, savedAt: null },
  sidebar: { metaFields: [] },
  publishing: null,
  surface: { kind: "form" },
  editing: { kind: "record", recordId: "r1", unsaved: false },
}

export function FormGalley(parts: GalleyParts): React.ReactElement {
  return (
    <MemoryRouter>
      <LocaleContext.Provider value={ENGLISH}>
        <InspectorScope resetKey="test">
          <GalleyView {...PLAIN} {...parts} />
        </InspectorScope>
      </LocaleContext.Provider>
    </MemoryRouter>
  )
}

/** Galley around publishing state handed straight in. */
export function PublishedGalley({ view, actions }: Pick<Publishing, "view" | "actions">): React.ReactElement {
  const publishing: Publishing = {
    view,
    actions,
    record: { model: testModel({ name: "Post" }), recordId: "r1", title: view.title },
    toHistory: () => undefined,
    share: null,
  }
  return <FormGalley publishing={publishing} />
}

/** Galley over a project, its publishing read from and written to the server the test stubs. */
export function PublishingGalley({ publishing }: { publishing: PublishingInput }): React.ReactElement {
  const bar = { ...PLAIN.bar, onSave: publishing.editor.onSave, saving: publishing.editor.saving }
  return (
    <MemoryRouter>
      <InspectorScope resetKey="test">
        <StudioGalleyView {...PLAIN} bar={bar} publishing={publishing} />
      </InspectorScope>
    </MemoryRouter>
  )
}
