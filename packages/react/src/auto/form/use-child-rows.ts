import { useCallback, useMemo } from "react"
import type { ModelDetails } from "@supatype/common/model-details"
import { useModels } from "../inputs/hooks/use-models.js"
import type { ChildRows } from "./child-form-context.js"
import { checkChildren, childRelations, EMPTY_CHILD_STATE, hasChildChanges, type ChildErrors, type ChildState } from "./child-rows.js"
import { addRow, commitRows, editRow, loadRows, removeRow } from "./child-state.js"
import { useKeyed } from "./use-keyed.js"

/**
 * The child rows of one record of a model: the relations its `children` lets a form edit, and the
 * rows each holds. The rows belong to the record, so they start over when another is loaded.
 */
export function useChildRows(model: ModelDetails, key: string): ChildRows {
  const models = useModels()
  const relations = useMemo(() => childRelations(model, models), [model, models])
  const kept = useKeyed<ChildState>(key, EMPTY_CHILD_STATE)
  const { set, read, value: state } = kept
  const load = useCallback((relation: string, rows: Parameters<typeof loadRows>[2]) => { set((now) => loadRows(now, relation, rows)) }, [set])
  const add = useCallback((relation: string) => {
    const found = relations[relation]
    if (found !== undefined) set((now) => addRow(now, found))
  }, [relations, set])
  const remove = useCallback((relation: string, id: string) => { set((now) => removeRow(now, relation, id)) }, [set])
  const edit = useCallback((relation: string, id: string, field: string, value: unknown) => { set((now) => editRow(now, { relation, id, field, value })) }, [set])
  const check = useCallback(() => checkChildren(relations, read()), [relations, read])
  const fail = useCallback((errors: ChildErrors) => { set((now) => ({ ...now, errors })) }, [set])
  const commit = useCallback<ChildRows["commit"]>((saved) => { set((now) => commitRows(now, { relations, ...saved })) }, [relations, set])
  const changed = useMemo(() => hasChildChanges(relations, state), [relations, state])
  return useMemo(() => ({ relations, state, changed, load, add, remove, edit, check, fail, commit }), [relations, state, changed, load, add, remove, edit, check, fail, commit])
}
