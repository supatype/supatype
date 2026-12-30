import React from "react"
import { useLocation, useParams } from "react-router-dom"
import { PageError } from "../components/ui.js"
import type { GlobalConfig, ModelConfig } from "../config.js"
import { useAdminConfig } from "../hooks/useAdminConfig.js"
import { useStudioNavigate, useStudioPath } from "../hooks/usePlaces.js"
import { isRecordDraft, type RecordDraft } from "../lib/duplicate-record.js"
import { recordRouteOf } from "../lib/record-key.js"
import { EditView } from "./EditView.js"
import { GlobalEditView } from "./GlobalEditView.js"
import { ListView } from "./ListView.js"
import { VersionHistory } from "./VersionHistory.js"

/** The routes that list and edit content, shared by Studio itself and a host that shows them in its own page. */

function ModelRoute({ children }: { children: (model: ModelConfig) => React.ReactElement }): React.ReactElement {
  const config = useAdminConfig()
  const { model: name } = useParams()
  const model = config.models.find((m) => m.name === name)
  return model === undefined ? <PageError>Model &quot;{name}&quot; not found</PageError> : children(model)
}

function GlobalNamed({ children }: { children: (global: GlobalConfig) => React.ReactElement }): React.ReactElement {
  const config = useAdminConfig()
  const { name } = useParams()
  const global = config.globals.find((g) => g.name === name)
  return global === undefined ? <PageError>Global &quot;{name}&quot; not found</PageError> : children(global)
}

export function CollectionListRoute(): React.ReactElement {
  const navigate = useStudioNavigate()
  // Keyed by model: one list's search, sort and page are not another's, and a sort on a column the
  // next model lacks is an error from PostgREST.
  return <ModelRoute>{(model) => <ListView key={model.name} model={model} onNavigate={(p) => { navigate(p) }} />}</ModelRoute>
}

/** Navigates for an edit form, carrying a create form's starting values in the history entry. */
function useEditNavigate(): (path: string, draft?: RecordDraft) => void {
  const navigate = useStudioNavigate()
  return (path, draft) => { navigate(path, draft === undefined ? undefined : { state: draft }) }
}

/** The starting values the history entry holds. It is whatever was put there, so it is checked before it seeds a form. */
function useCarriedDraft(): RecordDraft | undefined {
  const state: unknown = useLocation().state
  return isRecordDraft(state) ? state : undefined
}

export function CollectionCreateRoute(): React.ReactElement {
  const draft = useCarriedDraft()
  const onNavigate = useEditNavigate()
  return <ModelRoute>{(model) => <EditView model={model} draft={draft} onNavigate={onNavigate} />}</ModelRoute>
}

/** A record, or its version history: one path segment per key field after the model, then maybe `versions`. */
export function CollectionRecordRoute(): React.ReactElement {
  const path = useStudioPath()
  const draft = useCarriedDraft()
  const onNavigate = useEditNavigate()
  return (
    <ModelRoute>
      {(model) => {
        const record = recordRouteOf(model, path)
        if (record === undefined) return <PageError>{model.label} not found</PageError>
        if (record.versions) return <VersionHistory model={model} recordId={record.id} onNavigate={(p) => { onNavigate(p) }} />
        // A create whose links failed to save arrives here carrying them, still to be saved.
        // Keyed by the record, so switching to another one starts its form afresh rather than carrying this one's state.
        return <EditView key={`${model.name}/${record.id}`} model={model} recordId={record.id} draft={draft} onNavigate={onNavigate} />
      }}
    </ModelRoute>
  )
}

export function GlobalRoute(): React.ReactElement {
  // Keyed by the global, so switching to another starts its form afresh and saves into neither other.
  return <GlobalNamed>{(global) => <GlobalEditView key={global.name} global={global} />}</GlobalNamed>
}
