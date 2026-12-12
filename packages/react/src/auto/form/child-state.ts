import { blankRow, committedRows, withValue, type ChildErrors, type ChildRelation, type ChildRow, type ChildState, type RelationWrite, type RowId } from "./child-rows.js"

/** The changes a form's child rows go through, each a function of the state it is given, so the hook only has to apply them. */

function withRows(state: ChildState, relation: string, rows: readonly ChildRow[]): ChildState {
  return { ...state, rows: { ...state.rows, [relation]: rows } }
}

/** The state without the problem a row had, once the person has changed it. */
function withoutProblem(errors: ChildErrors, relation: string, id: RowId): ChildErrors {
  const forRelation = errors[relation]
  if (forRelation === undefined || !(id in forRelation)) return errors
  return { ...errors, [relation]: Object.fromEntries(Object.entries(forRelation).filter(([row]) => row !== id)) }
}

/** The rows a read found, taken in as the relation's rows. Rows already there are kept: a read that lands late never undoes an edit. */
export function loadRows(state: ChildState, relation: string, rows: readonly ChildRow[]): ChildState {
  return state.rows[relation] === undefined ? withRows(state, relation, rows) : state
}

/** A blank row added to the relation, unless it is at its cap. */
export function addRow(state: ChildState, relation: ChildRelation): ChildState {
  const rows = state.rows[relation.field] ?? []
  return rows.length >= relation.max ? state : withRows(state, relation.field, [...rows, blankRow(relation)])
}

/** A row taken out. One that exists is kept aside to be deleted on save. */
export function removeRow(state: ChildState, relation: string, id: RowId): ChildState {
  const rows = state.rows[relation] ?? []
  const gone = rows.find((row) => row.id === id)
  if (gone === undefined) return state
  const removed = gone.key === undefined ? state.removed : { ...state.removed, [relation]: [...(state.removed[relation] ?? []), gone] }
  return { ...withRows(state, relation, rows.filter((row) => row.id !== id)), removed, errors: withoutProblem(state.errors, relation, id) }
}

/** One field of one row set, and the problem that row had cleared. */
export function editRow(state: ChildState, edit: { relation: string; id: RowId; field: string; value: unknown }): ChildState {
  const rows = (state.rows[edit.relation] ?? []).map((row) => (row.id === edit.id ? withValue(row, edit.field, edit.value) : row))
  return { ...withRows(state, edit.relation, rows), errors: withoutProblem(state.errors, edit.relation, edit.id) }
}

/** What a save that went through leaves: created rows are the rows the route answered with, removed rows are gone, and nothing is wrong. */
export function commitRows(
  state: ChildState,
  saved: { relations: Readonly<Record<string, ChildRelation>>; origins: Readonly<Record<string, RelationWrite["origin"]>>; answers: Readonly<Record<string, { created: readonly Record<string, unknown>[] }>> },
): ChildState {
  const rows: Record<string, readonly ChildRow[]> = { ...state.rows }
  for (const [name, relation] of Object.entries(saved.relations)) {
    const held = state.rows[name]
    if (held !== undefined) rows[name] = committedRows(relation, held, saved.answers[name], saved.origins[name]?.create ?? [])
  }
  return { rows, removed: {}, errors: {} }
}
