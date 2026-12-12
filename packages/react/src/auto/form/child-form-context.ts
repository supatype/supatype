import React from "react"
import type { ChildCheck, ChildErrors, ChildRelation, ChildRow, ChildState, RelationWrite, RowId } from "./child-rows.js"

/** What an input that edits child rows reads and changes of the form around it. */
export interface ChildRows {
  /** The relations the form can edit, by field name. */
  relations: Readonly<Record<string, ChildRelation>>
  state: ChildState
  /** True when any relation has a row added, changed or removed. */
  changed: boolean
  /** Hand over the rows a read of the relation found. Stable. */
  load(relation: string, rows: readonly ChildRow[]): void
  add(relation: string): void
  remove(relation: string, id: RowId): void
  edit(relation: string, id: RowId, field: string, value: unknown): void
  /** Check the rows, and say what to send. Reads the rows as they are now, even changes not drawn yet. */
  check(): ChildCheck
  /** Show these problems on their rows. */
  fail(errors: ChildErrors): void
  /** The rows after a save: created rows become the rows the route answered with. */
  commit(saved: { origins: Readonly<Record<string, RelationWrite["origin"]>>; answers: Readonly<Record<string, { created: readonly Record<string, unknown>[] }>> }): void
}

/** The child rows of the form around the caller, or null when there is none or it edits none. */
export const ChildRowsContext = React.createContext<ChildRows | null>(null)

/** The relation of the surrounding form named `field` that it can edit, with how to edit it; undefined when it is read only. */
export function useChildRelation(field: string): { relation: ChildRelation; rows: ChildRows } | undefined {
  const rows = React.useContext(ChildRowsContext)
  const relation = rows?.relations[field]
  return rows === null || relation === undefined ? undefined : { relation, rows }
}
